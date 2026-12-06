import { describe, expect, it } from 'vitest';
import type { AgentRead } from './alerts-status';
import type { ConnectionsSnapshot } from './connections-status';
import type { WayInLine, WaysIn } from './exposure-types';
import type { FindingsSnapshot } from './findings-status';
import { tableSentence, type FilterNoun } from './filter-count';
import { NOW, PROD } from './fixtures/clusters';
import { linesTo } from './exposure';
import { wayInLine, waysIn } from './fixtures/exposure';
import { COUNTED_RESOURCES, COUNTED_WAYS, INVOICES_ROUTE, NO_WAYS, NO_WAYS_INGRESSES_REFUSED, snapshotOf, STOREFRONT_INGRESS, STOREFRONT_RESOURCES } from './fixtures/exposure-pages';
import { withPods, workload } from './fixtures/access';
import { ATLAS_B_AGENT, atlasB, recommenderAlert } from './fixtures/alerts';
import { about, DATA, withCounts, withLabel, withLoaded, withoutAnnotation, withStatus } from './fixtures/findings';
import recApp from './fixtures/kubescape/vulnerabilitymanifestsummaries.shop-recommender-app.get.json';
import recAppListItem from './fixtures/kubescape/vulnerabilitymanifestsummaries.shop-recommender-app.list-item.json';
import wcssRec from './fixtures/kubescape/workloadconfigurationscansummaries.shop-recommender.get.json';
import { complete, dataOf, RECORDS, replacing, TRAFFIC_RECORDS, trafficResources, without } from './fixtures/observed';
import { networkPolicy, RECOMMENDER_ANY_CALLER, SHOP, withPolicies } from './fixtures/shop';
import { STOREFRONT_ROUTE, STOREFRONT_WAITING, WEB as EXAMPLE_WEB, WEB_EXTERNAL } from './fixtures/way-in-lines';
import { clusterGraph } from './graph';
import { findingsData, type FindingsData } from './kubescape';
import { connectionsData, readProfile, unreadableProfile } from './profiles';
import type { ClusterResources, ClusterSnapshot } from './types';
import {
  findingsTabHref,
  findWorkload,
  kubescapeReadAt,
  oldFindingsLocation,
  summaryCards,
  WORKLOAD_TABS,
  workloadHref,
  workloadsFilter,
  workloadsLead,
  workloadsView,
  workloadTabsLabel,
  waysInLinesOf,
  type SummaryCard,
  type WorkloadsFilter,
  type WorkloadsView,
} from './workloads-page';

const RECOMMENDER = { namespace: 'shop', kind: 'Deployment', name: 'recommender' };
const REC = 'shop/Deployment/recommender';
const CART = 'shop/Deployment/cart';

/** A cluster's snapshot as the Workloads pages read it: its workloads, and Kubescape's findings and connections when given. */
const snapshot = (resources: ClusterResources, findings?: FindingsSnapshot, connections?: ConnectionsSnapshot): ClusterSnapshot => ({
  ...PROD,
  resources,
  ...(findings ? { findings } : {}),
  ...(connections ? { connections } : {}),
});
const read = (data: FindingsData): FindingsSnapshot => ({ state: 'read', at: NOW, data });
const recorded = (records: readonly unknown[]): ConnectionsSnapshot => ({ state: 'read', at: NOW, data: dataOf(records) });
/** Kubescape not answering, its last read holding no profile and no record netatlas could not read. */
const NOT_ANSWERING_NOTHING_READ: ConnectionsSnapshot = { state: 'unavailable', since: NOW, reason: 'timed out', last: { at: NOW, data: dataOf([]) } };

/** SHOP with Kubescape's findings read and its connections not read yet. */
const SHOP_READ = snapshot(SHOP, read(DATA));

/**
 * The traffic records with server's record complete, recommender's still learning and late's ended without a
 * record (too-large); client's started late, and coredns and istiod have no record of their own.
 */
const RECORDS_OF_EACH_STATE = replacing(
  replacing(replacing(TRAFFIC_RECORDS, RECORDS.server, complete(RECORDS.server)), RECORDS.recommender, withStatus(RECORDS.recommender, 'ready')),
  RECORDS.late,
  withStatus(RECORDS.late, 'too-large'),
);
/** The list of loaded packages Kubescape names for recommender's app container. */
const LOADED_LIST = { namespace: 'kubescape', name: 'replicaset-recommender-587c8cb65-app-c9f7-1aac' };
/** recommender's app container as Kubescape summarises it with relevancy: 8 high and 2 medium in its loaded packages. */
const LOADED_COUNTS = findingsData([withLoaded(recApp, { high: 8, medium: 2 }, LOADED_LIST)], []);
/** The traffic records with recommender's still learning, watched from its container's start. */
const LEARNING_FROM_START = replacing(TRAFFIC_RECORDS, RECORDS.recommender, complete(withStatus(RECORDS.recommender, 'ready')));

/** The Workloads table of a cluster with these filters, and by default with no way in. */
const view = (s: ClusterSnapshot, params: Readonly<Record<string, string | string[]>> = {}, ways: WaysIn = NO_WAYS): WorkloadsView => workloadsView(s, workloadsFilter(params), ways);
const rowOf = (v: WorkloadsView, id: string) => v.groups.flatMap((g) => g.rows).find((row) => row.id === id);
/** Each group's namespace with the names of its rows, in their order. */
const namesOf = (v: WorkloadsView) => v.groups.map((g) => [g.namespace, g.rows.map((row) => row.name)]);
/** The names of the rows shown, groups flattened in their order. */
const shownNames = (v: WorkloadsView) => v.groups.flatMap((g) => g.rows.map((row) => row.name));

describe('the address of a workload', () => {
  // Each part is a path segment of its own, so a name is never read as two.
  it("a workload's addresses", () => {
    expect([
      workloadHref('atlas-b', RECOMMENDER),
      workloadHref('atlas-b', RECOMMENDER, 'findings'),
      workloadHref('atlas-b', RECOMMENDER, 'behaviour'),
      workloadHref('a b', { namespace: 'shop', kind: 'Deployment', name: 'x/y' }),
    ]).toStrictEqual([
      '/workloads/atlas-b/shop/Deployment/recommender',
      '/workloads/atlas-b/shop/Deployment/recommender/findings',
      '/workloads/atlas-b/shop/Deployment/recommender/behaviour',
      '/workloads/a%20b/shop/Deployment/x%2Fy',
    ]);
  });

  // A link kept from before the Findings tab still opens it, with the filters its search held.
  it("the old address's Location keeps the search", () => {
    expect([oldFindingsLocation('atlas-b', 'shop', 'Deployment', 'recommender', '?fixed=1'), oldFindingsLocation('atlas-b', 'shop', 'Deployment', 'recommender', '')]).toStrictEqual([
      '/workloads/atlas-b/shop/Deployment/recommender/findings?fixed=1',
      '/workloads/atlas-b/shop/Deployment/recommender/findings',
    ]);
  });

  // The kind is part of the address, so a name the cluster holds under another kind finds nothing.
  it('a workload found by its address', () => {
    const g = clusterGraph(SHOP);
    expect([findWorkload(g, 'shop', 'Deployment', 'recommender')?.id, findWorkload(g, 'shop', 'StatefulSet', 'recommender')]).toStrictEqual([REC, null]);
  });

  // With Only in loaded packages on, a workload's link in the Findings table keeps that choice on its Findings tab.
  it("a workload's Findings tab, with and without Only in loaded packages", () => {
    expect([
      findingsTabHref('atlas-b', RECOMMENDER, false),
      findingsTabHref('atlas-b', RECOMMENDER, true),
      findingsTabHref('a b', { namespace: 'shop', kind: 'Deployment', name: 'x/y' }, true),
    ]).toStrictEqual([
      '/workloads/atlas-b/shop/Deployment/recommender/findings',
      '/workloads/atlas-b/shop/Deployment/recommender/findings?loaded=1',
      '/workloads/a%20b/shop/Deployment/x%2Fy/findings?loaded=1',
    ]);
  });

  // The namespace is part of the address: payments holds no recommender, though shop does.
  it('a workload is found only in the namespace its address names', () => {
    expect(findWorkload(clusterGraph(SHOP), 'payments', 'Deployment', 'recommender')).toBe(null);
  });

  it('the tabs', () => {
    expect([WORKLOAD_TABS.map((t) => t.label), workloadTabsLabel('recommender'), workloadsLead('atlas-b')]).toStrictEqual([
      ['Summary', 'Findings', 'Behaviour', 'Alerts', 'Ways in', 'Access'],
      'What recommender shows',
      'Every workload of atlas-b, with what restricts it, its ways in from outside, the calls Kubescape saw and what Kubescape found.',
    ]);
  });

  it("a workload's Alerts tab", () => {
    expect(workloadHref('atlas-b', RECOMMENDER, 'alerts')).toBe('/workloads/atlas-b/shop/Deployment/recommender/alerts');
  });

  it("a workload's Ways in tab", () => {
    expect(workloadHref('c', { namespace: 'shop', kind: 'Deployment', name: 'web' }, 'ways-in')).toBe('/workloads/c/shop/Deployment/web/ways-in');
  });

  // What the Roles and bindings grant the accounts a workload runs as: the last tab.
  it("a workload's Access tab, the last of its tabs", () => {
    expect([workloadHref('atlas-b', RECOMMENDER, 'access'), WORKLOAD_TABS.at(-1)]).toStrictEqual(['/workloads/atlas-b/shop/Deployment/recommender/access', { tab: 'access', label: 'Access' }]);
  });
});

describe('the Workloads filters', () => {
  it("the filter's parameters", () => {
    expect([workloadsFilter({ ns: ['shop', 'traffic'], open: '1', severe: '1', q: ' rec ' }), workloadsFilter({})]).toStrictEqual<WorkloadsFilter[]>([
      { namespaces: ['shop', 'traffic'], open: true, severe: true, exposed: false, alerts: false, query: 'rec' },
      { namespaces: null, open: false, severe: false, exposed: false, alerts: false, query: '' },
    ]);
  });

  it('the parameter of Exposed only', () => {
    expect(workloadsFilter({ exposed: '1' })).toStrictEqual<WorkloadsFilter>({ namespaces: null, open: false, severe: false, exposed: true, alerts: false, query: '' });
  });

  // SHOP's open workloads are recommender and coredns; recommender has 9 high on both sides, cart 8 failed controls
  // high, postgres 8 failed controls high and no vulnerability; the others have no result, so Critical or high only
  // leaves them out.
  it.each<[string, Record<string, string | string[]>, string[]]>([
    ['Open only', { open: '1' }, ['recommender', 'coredns']],
    ['Critical or high only', { severe: '1' }, ['recommender', 'cart', 'postgres']],
    ['Namespaces', { ns: ['payments', 'ingress'] }, ['postgres', 'api', 'gateway']],
    ['Search, a part of the name in any case', { q: 'REC' }, ['recommender']],
  ])('%s keeps the workloads it names', (_filter, params, expected) => {
    expect(shownNames(view(SHOP_READ, params))).toStrictEqual(expected);
  });
});

describe('the Workloads table', () => {
  // The same order as the Findings page's: by namespace, the groups and the rows most severe first by both sides added,
  // those without results last, by name.
  it('most severe first, by namespace', () => {
    expect(namesOf(view(SHOP_READ))).toStrictEqual([
      ['shop', ['recommender', 'cart', 'frontend']],
      ['payments', ['postgres', 'api']],
      ['ingress', ['gateway']],
      ['kube-system', ['coredns']],
    ]);
  });

  it('a group counts its workloads', () => {
    expect(view(SHOP_READ).groups.map((g) => [g.namespace, g.count])).toStrictEqual([
      ['shop', '3 workloads'],
      ['payments', '2 workloads'],
      ['ingress', '1 workload'],
      ['kube-system', '1 workload'],
    ]);
  });

  const PODS_FORBIDDEN: ClusterResources = { ...SHOP, pods: [], readErrors: [{ kind: 'pods', reason: 'forbidden' }] };

  // Without the pods no filter would list a workload, so the table says why instead of blaming the filters.
  it.each<[string, ClusterSnapshot, Record<string, string>, string]>([
    ['Pods forbidden', snapshot(PODS_FORBIDDEN, read(DATA)), {}, "Cannot read Pods: netatlas's role does not allow it. Without them, no workload can be listed."],
    ['no pod', snapshot({ ...SHOP, pods: [] }, read(DATA)), {}, 'No pod runs in this cluster, so it has no workload to list.'],
    ['filters that leave none', SHOP_READ, { q: 'no-such-workload' }, 'No workload matches these filters.'],
  ])('why the table is empty: %s', (_case, s, params, expected) => {
    const v = view(s, params);
    expect([v.groups, v.empty]).toStrictEqual([[], expected]);
  });
});

describe('the Workloads table while the findings were never read', () => {
  // Critical or high only leaves out every row whose findings netatlas never read, so the empty table says why, in the
  // words the cells use, and never reads as "no workload has a critical or high finding".
  it.each<[string, FindingsSnapshot, string]>([
    ['Kubescape not installed', { state: 'not-installed', since: NOW }, 'netatlas cannot tell which workloads have a critical or high finding: Kubescape is not installed.'],
    ['the first read not finished', { state: 'connecting' }, 'netatlas cannot tell which workloads have a critical or high finding: reading Kubescape.'],
    ['results netatlas may not read', { state: 'forbidden', since: NOW }, "netatlas cannot tell which workloads have a critical or high finding: may not read Kubescape's results."],
    [
      'Kubescape not answering, nothing read before',
      { state: 'unavailable', since: NOW, reason: 'timed out', last: null },
      'netatlas cannot tell which workloads have a critical or high finding: Kubescape is not answering.',
    ],
    // A read with no critical or high finding: the filter left every workload out.
    ['findings read, none critical or high', read(findingsData([], [])), 'No workload matches these filters.'],
  ])('Critical or high only, with %s', (_case, findings, expected) => {
    const v = view(snapshot(SHOP, findings), { severe: '1' });
    expect([v.groups, v.empty]).toStrictEqual([[], expected]);
  });

  // A namespace that runs no pod has no workload to choose.
  it('the namespaces offered leave out one without workloads', () => {
    const r: ClusterResources = { ...SHOP, namespaces: [...SHOP.namespaces, { name: 'empty', labels: { 'kubernetes.io/metadata.name': 'empty' } }] };
    expect(view(snapshot(r, read(DATA))).namespaces).toStrictEqual(['ingress', 'kube-system', 'payments', 'shop']);
  });
});

// With Critical or high only on, the rows left out are those with no such finding, and a result netatlas could not read,
// or one that is old while Kubescape does not answer, may belong to a row that the count does not have.
describe('Critical or high only, with Kubescape results that may be short', () => {
  const WORKLOAD: FilterNoun = { one: 'workload', many: 'workloads', by: 'these filters' };
  const UNREADABLE = findingsData([withoutAnnotation(recApp, 'kubescape.io/timestamp')], []);
  const EMPTIED = findingsData([recAppListItem], []);
  const NOT_ANSWERING: FindingsSnapshot = { state: 'unavailable', since: NOW, reason: 'timed out', last: { at: NOW, data: DATA } };

  it.each<[string, FindingsSnapshot, boolean]>([
    ['every result read', read(DATA), false],
    ['Kubescape not answering, the rows the last read', NOT_ANSWERING, true],
    ['a result netatlas could not read', read(UNREADABLE), true],
    ['a result the API answered without its results', read(EMPTIED), true],
  ])('the count may be more with %s: %s', (_case, findings, expected) => {
    expect(view(snapshot(SHOP, findings), { severe: '1' }).more).toBe(expected);
  });

  it('the count of rows left reads or more while Kubescape does not answer', () => {
    const v = view(snapshot(SHOP, NOT_ANSWERING), { severe: '1' });
    const rows = v.groups.reduce((n, g) => n + g.rows.length, 0);
    expect([rows, tableSentence(rows, WORKLOAD, v.more, v.empty)]).toStrictEqual([3, '3 or more workloads match these filters.']);
  });

  it('none left while a result could not be read says 0 or more, not that none matches', () => {
    const v = view(snapshot(SHOP, read(UNREADABLE)), { severe: '1' });
    expect([v.groups, tableSentence(0, WORKLOAD, v.more, v.empty)]).toStrictEqual([[], '0 or more workloads match these filters.']);
  });

  it('every result read gives the count with no or more', () => {
    const v = view(snapshot(SHOP, read(DATA)), { severe: '1' });
    expect(tableSentence(v.groups.reduce((n, g) => n + g.rows.length, 0), WORKLOAD, v.more, v.empty)).toBe('3 workloads match these filters.');
  });

  // With no read of Kubescape at all the table says why it is empty, which holds whatever the filters say.
  it('the sentence that gives a reason stays while Kubescape was never read', () => {
    const v = view(snapshot(SHOP, { state: 'not-installed', since: NOW }), { severe: '1' });
    expect(tableSentence(0, WORKLOAD, v.more, v.empty)).toBe(v.empty);
  });
});

describe("a workload's cells", () => {
  /** A row's vulnerabilities, failed controls and calls cells. */
  const cellsOf = (s: ClusterSnapshot, id: string) => {
    const row = rowOf(view(s), id);
    return row && [row.vulnerabilities, row.controls, row.calls];
  };
  /** A row's vulnerabilities and failed controls cells. */
  const sidesOf = (s: ClusterSnapshot, id: string) => cellsOf(s, id)?.slice(0, 2);

  // A cell of a source netatlas has not read says why, never 0.
  it('Kubescape not installed shows its words, never 0', () => {
    expect(cellsOf(snapshot(SHOP, { state: 'not-installed', since: NOW }, { state: 'not-installed', since: NOW }), REC)).toStrictEqual([
      'Kubescape is not installed',
      'Kubescape is not installed',
      'Kubescape is not installed',
    ]);
  });

  // While Kubescape does not answer, the last findings read stay, as the map's panel shows them.
  it.each<[string, FindingsSnapshot, string[]]>([
    ['findings not read yet', { state: 'connecting' }, ['reading Kubescape', 'reading Kubescape']],
    ['findings netatlas may not read', { state: 'forbidden', since: NOW }, ["may not read Kubescape's results", "may not read Kubescape's results"]],
    ['Kubescape not answering, nothing read before', { state: 'unavailable', since: NOW, reason: 'timed out', last: null }, ['Kubescape is not answering', 'Kubescape is not answering']],
    ['Kubescape not answering, with the last findings read', { state: 'unavailable', since: NOW, reason: 'timed out', last: { at: NOW, data: DATA } }, ['0 · 9', '0 · 9']],
  ])('the findings cells of %s', (_case, findings, expected) => {
    expect(sidesOf(snapshot(SHOP, findings), REC)).toStrictEqual(expected);
  });

  // recommender has 0 critical and 9 high on both sides; cart was scanned for its configuration only; a summary the API
  // gave without its results cannot be read, which is not the same as not scanned.
  it.each<[string, ClusterSnapshot, string, string[]]>([
    ['counted on both sides', SHOP_READ, REC, ['0 · 9', '0 · 9']],
    ['not scanned on one side', SHOP_READ, CART, ['not scanned', '0 · 8']],
    ['a result netatlas cannot read', snapshot(SHOP, read(findingsData([recAppListItem], []))), REC, ['cannot read', 'not scanned']],
  ])('counts and states of a side: %s', (_case, s, id, expected) => {
    expect(sidesOf(s, id)).toStrictEqual(expected);
  });

  const TRAFFIC_READ = snapshot(trafficResources(), read(DATA), recorded(RECORDS_OF_EACH_STATE));

  // The count is of the workload's calls either way: client made 5, server and recommender each took 1 from client.
  // coredns took one from client too, but with no record of its own it is not counted.
  it.each<[string, string, string]>([
    ['client, started late', 'traffic/Deployment/client', '5, started late'],
    ['server, complete', 'traffic/Deployment/server', '1'],
    ['recommender, still learning', REC, '1, still learning'],
    ['late, not recorded', 'traffic/Deployment/late', 'not recorded'],
    ['coredns, no record', 'kube-system/Deployment/coredns', 'no record'],
  ])('the calls Kubescape saw: %s', (_case, id, expected) => {
    expect(rowOf(view(TRAFFIC_READ), id)?.calls).toBe(expected);
  });

  // With no records to show, every row says why in the words of the connections' source.
  it.each<[string, ConnectionsSnapshot | undefined, string]>([
    ['connections not read yet', undefined, 'reading Kubescape'],
    ['connections netatlas may not read', { state: 'forbidden', since: NOW }, "may not read Kubescape's records"],
    ['Kubescape not installed', { state: 'not-installed', since: NOW }, 'Kubescape is not installed'],
    ['a Kubescape that does not serve them', { state: 'not-served', since: NOW }, 'not served by this Kubescape'],
    ['Kubescape not answering, nothing read before', { state: 'unavailable', since: NOW, reason: 'timed out', last: null }, 'Kubescape is not answering'],
    // A read that holds no record says nothing of any workload's calls.
    ['read, with no record at all', recorded([]), 'no record'],
    // A last read that held no record cannot say now that a workload has none, so the cell says what the connections
    // note says: Kubescape is not answering.
    ['Kubescape not answering, with a last read that holds no record', NOT_ANSWERING_NOTHING_READ, 'Kubescape is not answering'],
    // While Kubescape does not answer, the records read last are still shown.
    ['Kubescape not answering, with the last records read', { state: 'unavailable', since: NOW, reason: 'timed out', last: { at: NOW, data: dataOf(RECORDS_OF_EACH_STATE) } }, '1, still learning'],
  ])("recommender's calls cell with %s", (_case, connections, expected) => {
    expect(rowOf(view(snapshot(trafficResources(), read(DATA), connections)), REC)?.calls).toBe(expected);
  });

  // A record Kubescape wrote that netatlas could not get (here the API server answered 500) is not a record Kubescape
  // did not write, so the cell and the card say netatlas cannot read it.
  it('the calls of a workload whose record netatlas could not read', () => {
    const LATE = 'traffic/Deployment/late';
    const reads = [...without(TRAFFIC_RECORDS, RECORDS.late, RECORDS.lateOther).map(readProfile), unreadableProfile(RECORDS.late, 'the API server answered 500')];
    const s = snapshot(trafficResources(), read(DATA), { state: 'read', at: NOW, data: connectionsData(reads, { bytes: 0, ms: 0 }) });
    expect([rowOf(view(s), LATE)?.calls, summaryCards(s, LATE, NO_WAYS).find((card) => card.label === 'Calls Kubescape saw')?.value]).toStrictEqual(['cannot read', 'cannot read']);
  });

  // The list reads every package, as the Findings page does with Only in loaded packages off: recommender's loaded
  // packages hold no critical or high, and Critical or high only still keeps it by the 9 high of every package.
  it('Critical or high only reads the counts of every package, not the loaded ones', () => {
    const loadedMediumOnly = findingsData([withLoaded(recApp, { medium: 2 }, LOADED_LIST)], []);
    expect(rowOf(view(snapshot(trafficResources(), read(loadedMediumOnly)), { severe: '1' }), REC)?.vulnerabilities).toBe('0 · 9');
  });

  const cartAllow = SHOP.networkPolicies.find((p) => p.metadata.name === 'cart-allow');
  const EVERY_ADDRESS = [{ ipBlock: { cidr: '0.0.0.0/0' } }, { ipBlock: { cidr: '::/0' } }];
  /** cart's two policies, with cart-allow letting in and out every address: they restrict it in part and leave nothing to mark. */
  const CART_PLAIN = cartAllow && withPolicies(SHOP, networkPolicy('shop', 'cart-allow', { ...cartAllow.spec, ingress: [{ from: EVERY_ADDRESS }], egress: [{ to: EVERY_ADDRESS }] }));
  /** cart's app container with 1 critical vulnerability. */
  const CART_CRITICAL = findingsData([withCounts(withLabel(about(recApp, 'shop', 'cart'), 'kubescape.io/workload-container-name', 'app'), { critical: 1 })], []);
  const NETWORK_POLICIES_FORBIDDEN: ClusterResources = { ...SHOP, networkPolicies: [], readErrors: [{ kind: 'networkpolicies', reason: 'forbidden' }] };

  // The cell says what the map's box says of the workload's policies. An open workload says open once: its mark open and
  // vulnerable says it already, so such a workload shows its marks as they are, and any other open workload shows open
  // before its marks. A workload restricted both ways says so (in full when it is vulnerable), and a workload with no
  // mark names its policies.
  it.each<[string, ClusterSnapshot | undefined, string, string[]]>([
    ['an open workload with no policy', SHOP_READ, 'kube-system/Deployment/coredns', ['open']],
    ['an open workload with a critical or high vulnerability', SHOP_READ, REC, ['open and vulnerable']],
    ['restricted both ways', SHOP_READ, CART, ['restricted both ways']],
    ['restricted both ways, with a critical vulnerability', snapshot(SHOP, read(CART_CRITICAL)), CART, ['restricted both ways, vulnerable']],
    ['a workload that may call anything', SHOP_READ, 'payments/Deployment/postgres', ['may call anything']],
    ['two policies and no mark', CART_PLAIN && snapshot(CART_PLAIN, read(DATA)), CART, ['2 policies']],
    ['policies netatlas cannot read', snapshot(NETWORK_POLICIES_FORBIDDEN, read(DATA)), REC, ['cannot read its policies']],
  ])('the Policies cell of %s', (_case, s, id, expected) => {
    expect(s && rowOf(view(s), id)?.policies).toStrictEqual(expected);
  });
});

describe('the Summary tab', () => {
  // recommender in the traffic cluster: open with no policy, 0 critical and 9 high on both sides, its record started
  // late with one call in. Kubescape's summary of its container names no loaded counts, and the container is not
  // learning, so Loaded is not known. netatlas has not read the node agents' logs there, so Alerts says it is reading them.
  it('the Summary tab of the recommender', () => {
    expect(summaryCards(snapshot(trafficResources(), read(DATA), recorded(TRAFFIC_RECORDS)), REC, NO_WAYS)).toStrictEqual<SummaryCard[]>([
      { label: 'Pods', value: '1', note: null },
      { label: 'Runs as', value: 'recommender', note: null },
      { label: 'Policies', value: 'open and vulnerable', note: null },
      { label: 'Ways in', value: '0', note: null },
      { label: 'Vulnerabilities', value: '0 · 9', note: 'critical · high' },
      { label: 'Loaded', value: 'not known', note: 'Kubescape gave no loaded counts for a container of this workload' },
      { label: 'Failed controls', value: '0 · 9', note: 'critical · high' },
      { label: 'Alerts', value: 'reading the node agents', note: 'last 24 h' },
      { label: 'Calls Kubescape saw', value: '1, started late', note: null },
    ]);
  });

  // The card reads the row's Calls cell, so it follows the same rule as the cell.
  it("the Summary tab's calls card while Kubescape is not answering and its last read holds no record", () => {
    expect(summaryCards(snapshot(trafficResources(), read(DATA), NOT_ANSWERING_NOTHING_READ), REC, NO_WAYS).find((card) => card.label === 'Calls Kubescape saw')).toStrictEqual<SummaryCard>({
      label: 'Calls Kubescape saw',
      value: 'Kubescape is not answering',
      note: null,
    });
  });

  // Loaded is a part of Vulnerabilities: counts read as the other figures do, and a state without counts says why.
  it.each<[string, FindingsData, readonly unknown[], SummaryCard]>([
    ['loaded counts', LOADED_COUNTS, TRAFFIC_RECORDS, { label: 'Loaded', value: '0 · 8', note: 'critical · high' }],
    // Kubescape asks for a scan while a record still learns, so these counts can still grow.
    [
      'loaded counts of a container still learning from its start',
      LOADED_COUNTS,
      LEARNING_FROM_START,
      { label: 'Loaded', value: '0 · 8', note: 'critical · high, so far: Kubescape is still learning a container of this workload' },
    ],
    ['a container still learning from its start', DATA, LEARNING_FROM_START, { label: 'Loaded', value: 'not known yet', note: 'Kubescape is still learning a container of this workload' }],
    ['a workload not scanned', findingsData([], []), TRAFFIC_RECORDS, { label: 'Loaded', value: 'not scanned', note: null }],
  ])("the Summary tab's Loaded card with %s", (_case, data, records, expected) => {
    expect(summaryCards(snapshot(trafficResources(), read(data), recorded(records)), REC, NO_WAYS).find((card) => card.label === 'Loaded')).toStrictEqual(expected);
  });
});

describe('the ways in of each workload', () => {
  // web is behind two ways netatlas is sure of; cart behind the same two and one it is not sure of; frontend behind only
  // that one; api behind none, in a cluster netatlas read whole.
  const COUNTED = snapshotOf(COUNTED_RESOURCES);
  const WEB = 'shop/Deployment/web';

  it('the Ways in cell', () => {
    const v = view(COUNTED, {}, COUNTED_WAYS);
    expect([WEB, CART, 'shop/Deployment/frontend', 'payments/Deployment/api'].map((id) => rowOf(v, id)?.waysIn)).toStrictEqual(['2', '2 or more', 'cannot tell', '0']);
  });

  // Under the count: where a way in first reaches the workload and how many more surely do, then how many netatlas
  // cannot tell about. web and cart have no host line they are sure of, so the first reach is the load balancer's
  // address; a count of 0 has no line under it.
  it('the lines under the count', () => {
    const v = view(COUNTED, {}, COUNTED_WAYS);
    expect([WEB, CART, 'shop/Deployment/frontend', 'payments/Deployment/api'].map((id) => rowOf(v, id)?.waysInLines)).toStrictEqual([
      ['10.0.0.7, private address and 1 more'],
      ['10.0.0.7, private address and 1 more', '1 cannot tell'],
      ['1 cannot tell'],
      [],
    ]);
  });

  // A host and path netatlas is sure of comes first; the invoices route names no host and is not sure of invoicer.
  it('the lines under the count of the storefront ways', () => {
    const v = view(snapshotOf(STOREFRONT_RESOURCES), {}, waysIn([STOREFRONT_INGRESS, INVOICES_ROUTE]));
    expect(['shop/Deployment/frontend', CART, 'billing/Deployment/invoicer'].map((id) => rowOf(v, id)?.waysInLines)).toStrictEqual([
      ['shop.example.com/'],
      ['shop.example.com/cart'],
      ['1 cannot tell'],
    ]);
  });

  // A kind netatlas could not read makes the count cannot tell, yet no line leads to the workload, so none is under it.
  it('no line under a count netatlas cannot tell for a kind it could not read', () => {
    const row = rowOf(view(snapshotOf(STOREFRONT_RESOURCES), {}, NO_WAYS_INGRESSES_REFUSED), CART);
    expect(row && [row.waysIn, row.waysInLines]).toStrictEqual(['cannot tell', []]);
  });

  // A workload netatlas cannot tell about may be exposed, so Exposed only keeps it; only a certain 0 is left out.
  it('Exposed only', () => {
    expect(namesOf(view(COUNTED, { exposed: '1' }, COUNTED_WAYS))).toStrictEqual([['shop', ['cart', 'frontend', 'web']]]);
  });

  it('the Summary tab gives the count after the policies', () => {
    const cards = summaryCards(COUNTED, WEB, COUNTED_WAYS);
    expect([cards.map((card) => card.label), cards.find((card) => card.label === 'Ways in')]).toStrictEqual([
      ['Pods', 'Runs as', 'Policies', 'Ways in', 'Vulnerabilities', 'Loaded', 'Failed controls', 'Alerts', 'Calls Kubescape saw'],
      { label: 'Ways in', value: '2', note: null },
    ]);
  });
});

// The account is read from each pod's spec; a rollout that changes it runs as both until its old pods are gone.
describe('the accounts each workload runs as', () => {
  const ROLLOUT = snapshot(withPods(SHOP, workload('shop', 'rollout', 'b'), workload('shop', 'rollout', 'a').map((p) => ({ ...p, name: 'rollout-7f8e9d6c5-r5t6y' }))), read(DATA));

  it('the Runs as cell', () => {
    expect([rowOf(view(SHOP_READ), REC)?.runsAs, rowOf(view(ROLLOUT), 'shop/Deployment/rollout')?.runsAs]).toStrictEqual(['recommender', 'a, b']);
  });

  it('the Runs as card, after the pods', () => {
    expect(summaryCards(ROLLOUT, 'shop/Deployment/rollout', NO_WAYS).slice(0, 2)).toStrictEqual<SummaryCard[]>([
      { label: 'Pods', value: '2', note: null },
      { label: 'Runs as', value: 'a, b', note: null },
    ]);
  });
});

describe('the lines under the Ways in count', () => {
  const FIRST = wayInLine('shop.example.com/', STOREFRONT_INGRESS, true);
  const SECOND = wayInLine('shop.example.com/cart', STOREFRONT_INGRESS, true);
  const unsure = (line: WayInLine): WayInLine => ({ ...line, sure: false });

  it.each<[string, readonly WayInLine[], readonly string[]]>([
    ['no line', [], []],
    ['two host lines netatlas is sure of', [FIRST, SECOND], ['shop.example.com/ and 1 more']],
    // An unsure line is counted, never named: its reason is in the way's notes on the Ways in tab.
    ['two lines netatlas is not sure of', [unsure(FIRST), unsure(SECOND)], ['2 cannot tell']],
  ])('%s', (_case, lines, expected) => {
    expect(waysInLinesOf(lines)).toStrictEqual(expected);
  });

  // web of the exposure journey's objects: the Ingress host is sure but has no address yet, so the first reach is the
  // external IP, as on the map; the list is given every line, so its "and 1 more" counts the Ingress's line, which the
  // map leaves out.
  it('starts at the external IP for web, and counts the line of the Ingress that has no address yet', () => {
    expect(waysInLinesOf(linesTo(waysIn([STOREFRONT_ROUTE, STOREFRONT_WAITING, WEB_EXTERNAL]), EXAMPLE_WEB))).toStrictEqual(['203.0.113.10, public address and 1 more', '1 cannot tell']);
  });
});

describe('the Summary tab while the findings were never read', () => {
  const NOT_INSTALLED = snapshot(trafficResources(), { state: 'not-installed', since: NOW }, recorded(TRAFFIC_RECORDS));
  const cardOf = (label: string) => summaryCards(NOT_INSTALLED, REC, NO_WAYS).find((card) => card.label === label);

  // Loaded is a part of Vulnerabilities, so it says the findings' state as that card does.
  it("the Loaded card says the findings' state", () => {
    expect(cardOf('Loaded')).toStrictEqual<SummaryCard>({ label: 'Loaded', value: 'Kubescape is not installed', note: null });
  });

  // critical · high names the two counts of a value; a side never read has none.
  it('a side never read has no critical and high note', () => {
    expect([cardOf('Vulnerabilities'), cardOf('Failed controls')]).toStrictEqual<SummaryCard[]>([
      { label: 'Vulnerabilities', value: 'Kubescape is not installed', note: null },
      { label: 'Failed controls', value: 'Kubescape is not installed', note: null },
    ]);
  });
});

describe('the time of the read shown while Kubescape is not answering', () => {
  const THREE_HOURS_AGO = new Date('2026-11-27T07:00:00.000Z');
  const TWO_HOURS_AGO = new Date('2026-11-27T08:00:00.000Z');
  const FINDINGS_NOT_ANSWERING: FindingsSnapshot = { state: 'unavailable', since: NOW, reason: 'timed out', last: { at: THREE_HOURS_AGO, data: DATA } };
  const notAnswering = (records: readonly unknown[]): ConnectionsSnapshot => ({ state: 'unavailable', since: NOW, reason: 'timed out', last: { at: TWO_HOURS_AGO, data: dataOf(records) } });
  const NOTHING_READ_BEFORE = { state: 'unavailable', since: NOW, reason: 'timed out', last: null } as const;
  const tr = trafficResources();

  // A time is given only for a source whose last read is what the page shows: a read is now, and a last read that holds
  // no record is not shown (the cells then say Kubescape is not answering).
  it.each<[string, ClusterSnapshot, { readonly findings: string | null; readonly connections: string | null }]>([
    ['both sources read', snapshot(tr, read(DATA), recorded(TRAFFIC_RECORDS)), { findings: null, connections: null }],
    ['the findings not answering, with a last read', snapshot(tr, FINDINGS_NOT_ANSWERING, recorded(TRAFFIC_RECORDS)), { findings: '2026-11-27T07:00:00.000Z', connections: null }],
    ['the connections not answering, with a last read that holds a record', snapshot(tr, read(DATA), notAnswering(TRAFFIC_RECORDS)), { findings: null, connections: '2026-11-27T08:00:00.000Z' }],
    ['the connections not answering, with a last read that holds no record', snapshot(tr, read(DATA), notAnswering([])), { findings: null, connections: null }],
    ['both not answering, with a last read each', snapshot(tr, FINDINGS_NOT_ANSWERING, notAnswering(TRAFFIC_RECORDS)), { findings: '2026-11-27T07:00:00.000Z', connections: '2026-11-27T08:00:00.000Z' }],
    ['both not answering, nothing read before', snapshot(tr, NOTHING_READ_BEFORE, NOTHING_READ_BEFORE), { findings: null, connections: null }],
  ])('%s', (_case, s, expected) => {
    expect(kubescapeReadAt(s)).toStrictEqual(expected);
  });

  // The cards show the last read, so a container still learning in it is still learning on the Summary tab, as the
  // Calls card says, and the page gives the time of that read.
  it('the Summary tab takes a container still learning from the last read', () => {
    const cards = summaryCards(snapshot(tr, read(DATA), notAnswering(LEARNING_FROM_START)), REC, NO_WAYS);
    expect(cards.filter((card) => card.label === 'Loaded' || card.label === 'Calls Kubescape saw')).toStrictEqual<SummaryCard[]>([
      { label: 'Loaded', value: 'not known yet', note: 'Kubescape is still learning a container of this workload' },
      { label: 'Calls Kubescape saw', value: '1, still learning', note: null },
    ]);
  });
});

describe('what a row gives the table to mark', () => {
  /** recommender's configuration summary with only these controls, each failed with its severity as Kubescape writes it. */
  const failedControls = (failed: readonly (readonly [id: string, severity: string])[]) => ({
    ...wcssRec,
    spec: {
      ...wcssRec.spec,
      controls: Object.fromEntries(failed.map(([id, severity]) => [id, { controlID: id, severity: { severity, scoreFactor: 1 }, status: { status: 'failed', subStatus: '', info: '' } }])),
    },
  });
  const traffic = (data: FindingsData) => snapshot(trafficResources(), read(data));

  // A side is severe when it has counts and a critical or high one above 0; a side with no count has no severe count.
  it.each<[string, ClusterSnapshot, string, { readonly vulnerabilities: boolean; readonly controls: boolean }]>([
    [
      '0 critical and 9 high vulnerabilities, and a medium failed control',
      traffic(findingsData([recApp], [failedControls([['C-0001', 'Medium']])])),
      REC,
      { vulnerabilities: true, controls: false },
    ],
    ['a critical failed control only', traffic(findingsData([], [failedControls([['C-0001', 'Critical']])])), REC, { vulnerabilities: false, controls: true }],
    [
      'medium and low counts only',
      traffic(findingsData([withCounts(recApp, { high: 0, low: 2 })], [failedControls([['C-0001', 'Medium'], ['C-0002', 'Low']])])),
      REC,
      { vulnerabilities: false, controls: false },
    ],
    ['a workload not scanned', SHOP_READ, 'shop/Deployment/frontend', { vulnerabilities: false, controls: false }],
    ['findings never read', snapshot(SHOP, { state: 'not-installed', since: NOW }), REC, { vulnerabilities: false, controls: false }],
  ])('which counts are severe: %s', (_case, s, id, expected) => {
    expect(rowOf(view(s), id)?.severe).toStrictEqual(expected);
  });

  // The line that says the workload is open, wherever the Policies cell holds it: the map puts its mark open and
  // vulnerable after the workload's other marks.
  it.each<[string, ClusterSnapshot, string, [readonly string[], string | null]]>([
    ['an open workload with the mark open and vulnerable', SHOP_READ, REC, [['open and vulnerable'], 'open and vulnerable']],
    [
      'an open workload with other marks before open and vulnerable',
      snapshot(withPolicies(SHOP, RECOMMENDER_ANY_CALLER), read(DATA)),
      REC,
      [['any caller on every port', 'may call anything', 'open and vulnerable'], 'open and vulnerable'],
    ],
    ['an open workload without that mark', SHOP_READ, 'kube-system/Deployment/coredns', [['open'], 'open']],
    ['a workload that is not open', SHOP_READ, 'payments/Deployment/postgres', [['may call anything'], null]],
  ])('the line that says open: %s', (_case, s, id, expected) => {
    const row = rowOf(view(s), id);
    expect(row && [row.policies, row.openLine]).toStrictEqual(expected);
  });
});

// atlas-b's shop with alerts of recommender kept: one at 09:58 and one more than 24 hours before the read of 10:00.
describe('the alerts of a workload in the Workloads list', () => {
  const TWO_DAYS = [recommenderAlert('2026-12-05T09:58:00.000Z'), recommenderAlert('2026-12-04T09:59:00.000Z')];
  const FAILED_AGENT: AgentRead = { ...ATLAS_B_AGENT, pod: 'node-agent-fghij', node: 'atlas-b-worker', read: { state: 'failed', reason: 'the API server did not answer in 10 s' } };

  it('the parameter of With alerts', () => {
    expect(workloadsFilter({ alerts: '1' }).alerts).toBe(true);
  });

  it('With alerts keeps the workloads with an alert of the last 24 hours', () => {
    expect(shownNames(view(atlasB(TWO_DAYS), { alerts: '1' }))).toStrictEqual(['recommender']);
  });

  // While a node agent could not be read every cell may be more: a workload with none read still has 0 or more.
  it('With alerts keeps a workload whose count may be more, and leaves out one with 0 or more', () => {
    expect(shownNames(view(atlasB(TWO_DAYS, { agents: [ATLAS_B_AGENT, FAILED_AGENT] }), { alerts: '1' }))).toStrictEqual(['recommender']);
  });

  // A node agent that still has lines to read may not have read an alert of the 24 hours before the read.
  const WAITING = atlasB([recommenderAlert('2026-12-05T09:58:00.000Z')], { agents: [{ ...ATLAS_B_AGENT, waiting: true }] });

  it('With alerts keeps a workload whose count is 1 or more since a node agent is waiting to read more, not one of 0 or more', () => {
    expect(shownNames(view(WAITING, { alerts: '1' }))).toStrictEqual(['recommender']);
  });

  it('the Alerts card says there may be more since a node agent is waiting to read more', () => {
    expect(summaryCards(WAITING, REC, NO_WAYS).find((card) => card.label === 'Alerts')).toStrictEqual({ label: 'Alerts', value: '1 or more', note: 'last 24 h' });
  });

  // With alerts leaves out every row whose cell is a state's words, which must not read as no workload having an alert.
  const REFUSED = atlasB([], { agents: [{ ...ATLAS_B_AGENT, read: { state: 'refused' } }] });
  const NOT_INSTALLED = atlasB([], { agents: [], rules: { kind: 'read', served: false, rules: [], bindings: [] } });
  it.each<[string, ClusterSnapshot, string]>([
    ["netatlas may not read the node agent's log", REFUSED, "netatlas cannot tell which workloads have an alert: may not read the node agent's log."],
    ['Kubescape is not installed', NOT_INSTALLED, 'netatlas cannot tell which workloads have an alert: Kubescape is not installed.'],
    // Counted, with none of 1 or more: the filter left every workload out.
    ['the alerts were counted and no workload has one', atlasB([]), 'No workload matches these filters.'],
  ])('With alerts, in a cluster where %s', (_case, s, expected) => {
    const v = view(s, { alerts: '1' });
    expect([v.groups, v.empty]).toStrictEqual([[], expected]);
  });

  // The live region says `or more` while a workload the filter left out may have an alert netatlas did not count.
  it.each<[string, ClusterSnapshot, boolean]>([
    ['a workload left out has a count of 0 or more', atlasB(TWO_DAYS, { agents: [ATLAS_B_AGENT, FAILED_AGENT] }), true],
    ['every workload left out has a count of 0', atlasB(TWO_DAYS), false],
  ])('With alerts on, the rows left out may be more when %s', (_case, s, expected) => {
    expect(view(s, { alerts: '1' }).more).toBe(expected);
  });

  it('without With alerts the rows left out are none the alerts took out, whatever the cells say', () => {
    expect(view(atlasB(TWO_DAYS, { agents: [ATLAS_B_AGENT, FAILED_AGENT] })).more).toBe(false);
  });

  it("without With alerts, a cluster whose cells are a state's words lists its workloads as before", () => {
    const v = view(REFUSED);
    expect([v.empty, rowOf(v, REC)?.alerts]).toStrictEqual(['No workload matches these filters.', "may not read the node agent's log"]);
  });

  it('the Summary tab gives the Alerts card of the last 24 hours before the calls', () => {
    const cards = summaryCards(atlasB(TWO_DAYS), REC, NO_WAYS);
    expect([cards.map((card) => card.label).slice(-2), cards.find((card) => card.label === 'Alerts')]).toStrictEqual([
      ['Alerts', 'Calls Kubescape saw'],
      { label: 'Alerts', value: '1', note: 'last 24 h' },
    ]);
  });
});
