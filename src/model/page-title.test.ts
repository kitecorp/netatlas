import { describe, expect, it } from 'vitest';
import { ACCESS_TABS } from './access-page';
import { MENU, type View } from './menu';
import { accessTabTitle, findingsTitle, pageTitle, policyTitle, suggestionTitle, viewTitle, workloadPageTitle } from './page-title';

// The title of a page names what the address names, then netatlas, and it never holds a filter, so a filter or a live
// refresh does not change it.

describe('pageTitle', () => {
  it.each<[string, readonly string[], string]>([
    ['a page with no name of its own', [], 'netatlas'],
    ['a view', ['Overview'], 'Overview · netatlas'],
    ['a view of one cluster', ['Alerts', 'atlas-b'], 'Alerts · atlas-b · netatlas'],
    ['a tab of one workload', ['Alerts', 'shop / recommender', 'atlas-b'], 'Alerts · shop / recommender · atlas-b · netatlas'],
    // Text stays text: the page escapes it when it renders the title.
    ['a name that holds markup characters', ['Alerts', 'a<b&c'], 'Alerts · a<b&c · netatlas'],
  ])('%s', (_case, parts, expected) => {
    expect(pageTitle(parts)).toBe(expected);
  });
});

// A policy's page names the kind of policy as Kubernetes does, with its namespace unless the kind has none.
describe('policyTitle', () => {
  it.each<[string, Parameters<typeof policyTitle>, string]>([
    ['a NetworkPolicy', ['NetworkPolicy', 'prod-eu-1', 'shop', 'cart-allow'], 'NetworkPolicy shop / cart-allow · prod-eu-1 · netatlas'],
    ['an AuthorizationPolicy', ['AuthorizationPolicy', 'prod-eu-1', 'shop', 'cart-callers'], 'AuthorizationPolicy shop / cart-callers · prod-eu-1 · netatlas'],
    ['a CiliumNetworkPolicy', ['CiliumNetworkPolicy', 'prod-eu-1', 'shop', 'cart-in'], 'CiliumNetworkPolicy shop / cart-in · prod-eu-1 · netatlas'],
    // A cluster-wide policy is in no namespace.
    ['a CiliumClusterwideNetworkPolicy', ['CiliumClusterwideNetworkPolicy', 'prod-eu-1', null, 'deny-all'], 'CiliumClusterwideNetworkPolicy deny-all · prod-eu-1 · netatlas'],
  ])('%s', (_case, args, expected) => {
    expect(policyTitle(...args)).toBe(expected);
  });
});

// A workload's tab and a suggestion's page name the workload only once the cluster has been read and holds it: before
// that netatlas cannot tell whether the address names a workload, so none of its text goes in a title.
describe('the title of a workload page', () => {
  it.each<[string, Parameters<typeof workloadPageTitle>, string]>([
    ['the summary of a workload of a cluster that was read', ['read', null, 'atlas-b', 'shop', 'recommender'], 'shop / recommender · atlas-b · netatlas'],
    ['a tab of a workload of a cluster that was read', ['read', 'Alerts', 'atlas-b', 'shop', 'recommender'], 'Alerts · shop / recommender · atlas-b · netatlas'],
    ['the summary at an address of a cluster not read yet', ['not-read', null, 'atlas-b', 'shop', 'recommender'], 'atlas-b · netatlas'],
    ['a tab at an address of a cluster not read yet', ['not-read', 'Ways in', 'atlas-b', 'shop', 'recommender'], 'Ways in · atlas-b · netatlas'],
    ['a name that holds markup characters, in a cluster not read yet', ['not-read', 'Alerts', 'atlas-b', 'a<b', 'c&d'], 'Alerts · atlas-b · netatlas'],
  ])('%s', (_case, args, expected) => {
    expect(workloadPageTitle(...args)).toBe(expected);
  });

  it.each<[string, Parameters<typeof suggestionTitle>, string]>([
    ['a suggestion of a cluster that was read', ['read', 'atlas-b', 'shop', 'recommender'], 'Suggested NetworkPolicy for shop / recommender · atlas-b · netatlas'],
    ['a suggestion at an address of a cluster not read yet', ['not-read', 'atlas-b', 'shop', 'recommender'], 'Suggested NetworkPolicy · atlas-b · netatlas'],
  ])('%s', (_case, args, expected) => {
    expect(suggestionTitle(...args)).toBe(expected);
  });
});

// Findings has two tabs at two addresses, and each page has a title of its own, in the form the Access tabs use.
describe('findingsTitle', () => {
  it.each<[string, Parameters<typeof findingsTitle>, string]>([
    ['the Workloads tab', ['workloads', 'atlas-b'], 'Findings · atlas-b · netatlas'],
    ['the Other resources tab', ['other', 'atlas-b'], 'Other resources · Findings · atlas-b · netatlas'],
  ])('%s', (_case, args, expected) => {
    expect(findingsTitle(...args)).toBe(expected);
  });
});

// A view's title is the name its menu item carries, so renaming an item renames the title with it; the Policy map's item
// is the one whose name is not its view's id.
describe('viewTitle', () => {
  const ITEMS = MENU.flatMap((g) => g.items);
  const labelOf = (view: View): string => ITEMS.find((i) => i.view === view)?.label ?? `no menu item for ${view}`;

  it.each(ITEMS.map((i) => [i.view]))('the %s view of every cluster is titled with its menu item', (view) => {
    expect(viewTitle(view)).toBe(`${labelOf(view)} · netatlas`);
  });

  it.each<[View]>([['map'], ['access'], ['overview']])('the %s view of one cluster names the cluster after the menu item', (view) => {
    expect(viewTitle(view, 'prod-eu-1')).toBe(`${labelOf(view)} · prod-eu-1 · netatlas`);
  });
});

// Access has five tabs at five addresses. Each other tab is titled with its label from ACCESS_TABS, then Access, then the
// cluster; the Overview tab is the page of the cluster itself, so it carries the title of the Access view.
describe('accessTabTitle', () => {
  const ACCESS = MENU.flatMap((g) => g.items).find((i) => i.view === 'access')?.label ?? 'no menu item for access';

  it.each(ACCESS_TABS.filter((t) => t.tab !== 'overview').map((t) => [t.tab, t.label]))('the %s tab is titled with its label, then the view, then the cluster', (tab, label) => {
    expect(accessTabTitle(tab as (typeof ACCESS_TABS)[number]['tab'], 'prod-eu-1')).toBe(`${label} · ${ACCESS} · prod-eu-1 · netatlas`);
  });

  it('the Overview tab is titled as the Access view of the cluster', () => {
    expect(accessTabTitle('overview', 'prod-eu-1')).toBe(`${ACCESS} · prod-eu-1 · netatlas`);
  });
});
