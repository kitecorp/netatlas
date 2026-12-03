import { describe, expect, it } from 'vitest';
import { ago, DEV, EDGE, EDGE_SINCE, NOW, PROD } from './fixtures/clusters';
import { about, DATA, withStatus } from './fixtures/findings';
import recApp from './fixtures/kubescape/vulnerabilitymanifestsummaries.shop-recommender-app.get.json';
import recAppListItem from './fixtures/kubescape/vulnerabilitymanifestsummaries.shop-recommender-app.list-item.json';
import wcssRbac from './fixtures/kubescape/workloadconfigurationscansummaries.rbac-record.get.json';
import wcssRec from './fixtures/kubescape/workloadconfigurationscansummaries.shop-recommender.get.json';
import { RECOMMENDER_AT_SERVICE, RECOMMENDER_DENY, SHOP, WAYPOINT_SHOP, WITH_ISTIOD, withPolicies } from './fixtures/shop';
import { findingsCells, type FindingsCells } from './findings';
import type { FindingsSnapshot } from './findings-status';
import { findingsData, type FindingsData } from './kubescape';
import { addedActions, emptyTableText, matchesSearch, needsAttention, overviewRows, overviewTotals, policyCountText, totalNote, type Attention, type OverviewTotals } from './overview';
import type { ClusterResources, ClusterSnapshot } from './types';

const CONNECTING: ClusterSnapshot = { name: 'new-1', status: { state: 'connecting' }, synced: false };

const t1 = NOW;

/** A reachable cluster holding `r`, read as prod-eu-1 is. */
const snapshotOf = (r: ClusterResources, name = PROD.name): ClusterSnapshot => ({ ...PROD, name, resources: r });

/** Kubescape's results, read at t1. */
const readOf = (data: FindingsData): FindingsSnapshot => ({ state: 'read', at: t1, data });

/** `s` with its resources changed by `change`. */
const withResources = (s: ClusterSnapshot, change: (r: ClusterResources) => ClusterResources): ClusterSnapshot => {
  if (!s.resources) throw new Error(`${s.name} has no resources`);
  return { ...s, resources: change(s.resources) };
};

/** prod-eu-1 with a DENY policy as recommender's only Istio policy: recommender has a policy, and no ALLOW policy selects it, so it is still open. */
const ONLY_A_DENY = withResources(PROD, (r) => withPolicies(r, RECOMMENDER_DENY));

it('gives one row per cluster', () => {
  expect(overviewRows([PROD, EDGE, CONNECTING])).toStrictEqual([
    {
      kind: 'reachable',
      name: 'prod-eu-1',
      kubernetes: '1.37',
      workloads: 7,
      policies: { read: 7, cannotRead: [] },
      networkPolicies: 5,
      open: 2,
      enforcer: 'Calico',
      istio: 'sidecars',
      reading: false,
      dataAt: ago(4_000),
      cannotRead: [],
      meshEgress: [],
      findings: { kind: 'state', text: 'reading Kubescape' },
      openAndVulnerable: null,
      findingsReadAt: null,
    },
    {
      kind: 'unreachable',
      name: 'edge-ap',
      since: EDGE_SINCE,
      reason: 'the API server stopped answering',
      dataAt: ago(720_000),
      workloads: 31,
      policies: { read: 4, cannotRead: [] },
    },
    { kind: 'connecting', name: 'new-1' },
  ]);
});

it.each<[string, ClusterSnapshot, Record<string, unknown>]>([
  ['an EKS version gives its major.minor', DEV, { kubernetes: '1.37' }],
  ['no enforcer found', DEV, { enforcer: 'none found: policies may not be enforced', open: 31, workloads: 32 }],
  ['a reachable cluster not read yet is still connecting', { ...PROD, resources: undefined, syncedAt: undefined, synced: false }, { kind: 'connecting', name: 'prod-eu-1' }],
  // The data age has one source, the time the reader last held the cluster's state, on every page.
  ['a reachable cluster whose reader starts again shows how old its data is', { ...PROD, syncedAt: ago(180_000), synced: false }, { reading: true, dataAt: ago(180_000) }],
  ['a workload only a DENY policy selects is counted open', ONLY_A_DENY, { policies: { read: 8, cannotRead: [] }, open: 2 }],
  ['a cluster whose Kubescape was read shows its critical and high totals', { ...PROD, findings: readOf(DATA) }, { findings: { kind: 'sides', vulnerabilities: '0 · 9', controls: '0 · 25' } }],
  [
    'while Kubescape is not answering, the open and vulnerable of the last findings read',
    { ...PROD, findings: { state: 'unavailable', since: t1, reason: "Kubescape's storage did not answer", last: { at: t1, data: DATA } } },
    { findings: { kind: 'state', text: 'Kubescape is not answering' }, openAndVulnerable: 1, findingsReadAt: t1.toISOString() },
  ],
])('reachable row %#: %s', (_name, snapshot, expected) => {
  const [row] = overviewRows([snapshot]);
  expect(Object.fromEntries(Object.keys(expected).map((k) => [k, (row as Record<string, unknown> | undefined)?.[k]]))).toStrictEqual(expected);
});

it.each<[string, ClusterSnapshot, Record<string, unknown>]>([
  [
    'unreachable and never seen keeps nulls for what it does not know',
    { name: 'far-1', status: { state: 'unreachable', since: ago(30_000), reason: 'the API server refused the connection' }, synced: false },
    { kind: 'unreachable', name: 'far-1', since: ago(30_000), reason: 'the API server refused the connection', dataAt: null, workloads: null, policies: null },
  ],
  [
    'unreachable counts its data from the reader, not from the last answer of the API server',
    { ...EDGE, status: { state: 'unreachable', since: EDGE_SINCE, reason: 'the API server stopped answering', lastSeen: ago(60_000) }, syncedAt: ago(10_800_000) },
    { kind: 'unreachable', name: 'edge-ap', since: EDGE_SINCE, reason: 'the API server stopped answering', dataAt: ago(10_800_000), workloads: 31, policies: { read: 4, cannotRead: [] } },
  ],
])('unreachable row %#: %s', (_name, snapshot, expected) => {
  expect(overviewRows([snapshot])).toStrictEqual([expected]);
});

describe('a kind netatlas may not read says so and never counts as open', () => {
  it.each<[string, ClusterSnapshot, Record<string, unknown>]>([
    [
      'a 403 on AuthorizationPolicies',
      withResources(PROD, (r) => ({ ...r, authorizationPolicies: [], readErrors: [{ kind: 'authorizationpolicies', reason: 'forbidden' }] })),
      { policies: { read: 5, cannotRead: ['authorizationpolicies'] }, open: null, cannotRead: ["Cannot read AuthorizationPolicies: netatlas's role does not allow it."] },
    ],
    [
      'a 403 on NetworkPolicies and pods',
      withResources(PROD, (r) => ({
        ...r,
        pods: [],
        networkPolicies: [],
        readErrors: [
          { kind: 'pods', reason: 'forbidden' },
          { kind: 'networkpolicies', reason: 'forbidden' },
        ],
      })),
      {
        workloads: null,
        policies: { read: 2, cannotRead: ['networkpolicies'] },
        networkPolicies: null,
        open: null,
        cannotRead: ["Cannot read Pods: netatlas's role does not allow it.", "Cannot read NetworkPolicies: netatlas's role does not allow it."],
      },
    ],
    [
      'a 403 on NetworkPolicies where Istio is not installed reads no policy at all',
      withResources(DEV, (r) => ({ ...r, networkPolicies: [], readErrors: [{ kind: 'networkpolicies', reason: 'forbidden' }] })),
      { policies: { read: null, cannotRead: ['networkpolicies'] }, networkPolicies: null, open: null },
    ],
    [
      'a 403 on DaemonSets says the enforcer and the Istio mode cannot be read',
      withResources(PROD, (r) => ({ ...r, enforcer: null, readErrors: [{ kind: 'daemonsets', reason: 'forbidden' }] })),
      { enforcer: 'cannot read', istio: 'cannot read', cannotRead: ["Cannot read DaemonSets: netatlas's role does not allow it."] },
    ],
  ])('cannot read %#: %s', (_name, snapshot, expected) => {
    const [row] = overviewRows([snapshot]);
    expect(Object.fromEntries(Object.keys(expected).map((k) => [k, (row as Record<string, unknown> | undefined)?.[k]]))).toStrictEqual(expected);
  });
});

it.each<[string, ClusterSnapshot[], OverviewTotals]>([
  ['prod, dev and edge', [PROD, DEV, EDGE], { clusters: 3, unreachable: 1, workloads: { value: 39, missing: [] }, policies: { value: 10, missing: [] }, open: { value: 33, missing: [] } }],
  [
    'a workload only a DENY policy selects is counted open',
    [ONLY_A_DENY, DEV, EDGE],
    { clusters: 3, unreachable: 1, workloads: { value: 39, missing: [] }, policies: { value: 11, missing: [] }, open: { value: 33, missing: [] } },
  ],
])('totals the reachable clusters and counts the unreachable %#: %s', (_name, snapshots, expected) => {
  expect(overviewTotals(overviewRows(snapshots))).toStrictEqual(expected);
});

it('never adds a count netatlas could not read to a total as nothing', () => {
  const noIstio = withResources(PROD, (r) => ({ ...r, authorizationPolicies: [], readErrors: [{ kind: 'authorizationpolicies', reason: 'forbidden' }] }));
  expect(overviewTotals(overviewRows([noIstio, DEV]))).toStrictEqual({
    clusters: 2,
    unreachable: 0,
    workloads: { value: 39, missing: [] },
    policies: { value: 8, missing: ['prod-eu-1'] },
    open: { value: 31, missing: ['prod-eu-1'] },
  });
});

it.each<[string, Parameters<typeof policyCountText>, string]>([
  ['every kind read, in a cell', [{ read: 7, cannotRead: [] }, 'cell'], '7'],
  ['one kind refused, in a cell', [{ read: 2, cannotRead: ['authorizationpolicies'] }, 'cell'], '2 · cannot read AuthorizationPolicies'],
  ['nothing read, in a cell', [{ read: null, cannotRead: ['networkpolicies', 'authorizationpolicies'] }, 'cell'], 'cannot read NetworkPolicies and AuthorizationPolicies'],
  ['every kind read, in a sentence', [{ read: 1, cannotRead: [] }, 'sentence'], '1 policy'],
  ['one kind refused, in a sentence', [{ read: 4, cannotRead: ['networkpolicies'] }, 'sentence'], '4 policies, cannot read NetworkPolicies'],
])('policyCountText %#: %s', (_name, args, expected) => {
  expect(policyCountText(...args)).toBe(expected);
});

it.each<[string, Parameters<typeof totalNote>, string]>([
  ['a whole total', [{ value: 10, missing: [] }, 'NetworkPolicy and Istio'], 'NetworkPolicy and Istio'],
  ['a total missing two clusters', [{ value: 8, missing: ['dev-eu', 'prod-eu-1'] }, 'NetworkPolicy and Istio'], 'NetworkPolicy and Istio, not counting what netatlas cannot read in dev-eu and prod-eu-1'],
])('totalNote %#: %s', (_name, args, expected) => {
  expect(totalNote(...args)).toBe(expected);
});

const ONE_OPEN = withResources(DEV, (r) => ({ ...r, pods: r.pods.filter((p) => p.name.startsWith('svc-01-') || p.name.startsWith('web-')), networkPolicies: r.networkPolicies.slice(0, 1) }));

it.each<[string, ClusterSnapshot[], { title: string; text: string }[]]>([
  [
    'over prod, dev and edge',
    [PROD, DEV, EDGE],
    [
      { title: 'Policies not enforced', text: 'dev-eu has 3 NetworkPolicies, but no enforcer was found, so they may do nothing.' },
      { title: 'Open workloads', text: '33 workloads in 2 clusters are open: nothing restricts who may call them. Most are in dev-eu (31).' },
    ],
  ],
  [
    'singular forms',
    [ONE_OPEN],
    [
      { title: 'Policies not enforced', text: 'dev-eu has 1 NetworkPolicy, but no enforcer was found, so it may do nothing.' },
      { title: 'Open workloads', text: '1 workload in 1 cluster is open: nothing restricts who may call it.' },
    ],
  ],
  [
    'no Most are in clause when one cluster holds them all',
    [DEV, EDGE],
    [
      { title: 'Policies not enforced', text: 'dev-eu has 3 NetworkPolicies, but no enforcer was found, so they may do nothing.' },
      { title: 'Open workloads', text: '31 workloads in 1 cluster are open: nothing restricts who may call them.' },
    ],
  ],
  ['nothing left', [EDGE, CONNECTING], [{ title: '', text: 'Nothing needs attention.' }]],
  [
    'a kind netatlas cannot read, with nothing else to look at',
    [withResources(PROD, (r) => ({ ...r, pods: [], readErrors: [{ kind: 'pods', reason: 'forbidden' }] }))],
    [{ title: 'Cannot read', text: "prod-eu-1: Cannot read Pods: netatlas's role does not allow it." }],
  ],
])('needsAttention %#: %s', (_name, snapshots, expected) => {
  expect(needsAttention(overviewRows(snapshots))).toStrictEqual(expected);
});

// cart and api leave the mesh, so only frontend's sidecar misses istiod; the refused DaemonSets add a Cannot read item.
const FRONTEND_GAP: ClusterSnapshot = {
  ...PROD,
  name: 'shop',
  resources: {
    ...WITH_ISTIOD,
    pods: WITH_ISTIOD.pods.map((p) => (p.workload.name === 'cart' || p.workload.name === 'api' ? { ...p, mesh: 'none' } : p)),
    readErrors: [{ kind: 'daemonsets', reason: 'forbidden' }],
  },
};

it.each<[string, FindingsSnapshot | undefined, FindingsCells]>([
  ['no Kubescape source yet', undefined, { kind: 'state', text: 'reading Kubescape' }],
  ['connecting', { state: 'connecting' }, { kind: 'state', text: 'reading Kubescape' }],
  ['not installed', { state: 'not-installed', since: t1 }, { kind: 'state', text: 'Kubescape is not installed' }],
  ['forbidden', { state: 'forbidden', since: t1 }, { kind: 'state', text: "may not read Kubescape's results" }],
  ['not answering', { state: 'unavailable', since: t1, reason: "Kubescape's storage did not answer", last: null }, { kind: 'state', text: 'Kubescape is not answering' }],
  ['read', readOf(DATA), { kind: 'sides', vulnerabilities: '0 · 9', controls: '0 · 25' }],
  ['read, no vulnerability record', readOf(findingsData([], [wcssRec])), { kind: 'sides', vulnerabilities: 'no results yet', controls: '0 · 9' }],
  ['read, no configuration record', readOf(findingsData([recApp], [])), { kind: 'sides', vulnerabilities: '0 · 9', controls: 'no results yet' }],
  // A side whose records could not be read counts nothing: 0 · 0 would read as no critical and no high, and no
  // results yet would send a person to wait for a scan that cannot help.
  ['read, only an emptied vulnerability record', readOf(findingsData([recAppListItem], [wcssRec])), { kind: 'sides', vulnerabilities: 'cannot read', controls: '0 · 9' }],
  // Records read, none counted in the totals: a result Kubescape could not scan, and an RBAC record (an Other resource).
  [
    'read, nothing counted on either side',
    readOf(findingsData([withStatus(recApp, 'unsupported-schema')], [wcssRbac])),
    { kind: 'sides', vulnerabilities: 'no results yet', controls: 'no results yet' },
  ],
])('findings cells %#: %s', (_n, f, expected) => expect(findingsCells({ ...snapshotOf(SHOP), findings: f })).toStrictEqual(expected));

it('a cluster whose pods cannot be read says cannot read in both findings cells', () =>
  expect(findingsCells({ ...snapshotOf({ ...SHOP, pods: [], readErrors: [{ kind: 'pods', reason: 'forbidden' }] }), findings: readOf(DATA) })).toStrictEqual({
    kind: 'sides',
    vulnerabilities: 'cannot read',
    controls: 'cannot read',
  }));

it('puts the open and vulnerable first, with a link', () =>
  expect(needsAttention(overviewRows([{ ...snapshotOf(SHOP, 'atlas-b'), findings: readOf(DATA) }]))[0]).toStrictEqual({
    title: 'Open and vulnerable',
    text: 'atlas-b: 1 open workload with critical or high vulnerabilities',
    href: '/findings/atlas-b?open=1&severity=high&side=vulnerabilities',
  }));

// recommender and coredns, both open, each with recommender's 9 high vulnerabilities in its own container.
const TWO = findingsData([recApp, about(recApp, 'kube-system', 'coredns')], []);

it.each<[string, ClusterSnapshot[], Attention[]]>([
  // recommender is open with 9 high failed controls and no vulnerability record.
  ['none while no open workload has a critical or high vulnerability', [{ ...snapshotOf(SHOP, 'atlas-b'), findings: readOf(findingsData([], [wcssRec])) }], []],
  [
    'one item for each cluster, workloads for more than one',
    [
      { ...snapshotOf(SHOP, 'atlas-a'), findings: readOf(DATA) },
      { ...snapshotOf(SHOP, 'atlas-b'), findings: readOf(TWO) },
    ],
    [
      { title: 'Open and vulnerable', text: 'atlas-a: 1 open workload with critical or high vulnerabilities', href: '/findings/atlas-a?open=1&severity=high&side=vulnerabilities' },
      { title: 'Open and vulnerable', text: 'atlas-b: 2 open workloads with critical or high vulnerabilities', href: '/findings/atlas-b?open=1&severity=high&side=vulnerabilities' },
    ],
  ],
  // The count comes from the last findings read, which may be old, so the item carries when they were read.
  [
    'while Kubescape is not answering, with the time the findings were read',
    [{ ...snapshotOf(SHOP, 'atlas-b'), findings: { state: 'unavailable', since: t1, reason: "Kubescape's storage did not answer", last: { at: new Date('2026-11-28T14:01:00.000Z'), data: DATA } } }],
    [
      {
        title: 'Open and vulnerable',
        text: 'atlas-b: 1 open workload with critical or high vulnerabilities',
        href: '/findings/atlas-b?open=1&severity=high&side=vulnerabilities',
        readAt: '2026-11-28T14:01:00.000Z',
      },
    ],
  ],
])('open and vulnerable %#: %s', (_n, snapshots, expected) => expect(needsAttention(overviewRows(snapshots)).filter((i) => i.title === 'Open and vulnerable')).toStrictEqual(expected));

it('names what keeps a workload from istiod after the open workloads and before what cannot be read', () => {
  const items = needsAttention(overviewRows([FRONTEND_GAP]));
  expect([items.map((i) => i.title), items.filter((i) => i.title === 'Egress the mesh needs')]).toStrictEqual([
    ['Open workloads', 'Egress the mesh needs', 'Cannot read'],
    [{ title: 'Egress the mesh needs', text: 'shop: shop / frontend cannot reach istiod on TCP 15012 (frontend-allow). New pods do not become ready while these policies apply: their sidecar waits for configuration from istiod.' }],
  ]);
});

describe('matchesSearch', () => {
  it.each<[string, string, string[]]>([
    ['nothing, which keeps every cluster', '  ', ['prod-eu-1', 'dev-eu', 'edge-ap', 'new-1']],
    ['part of a cluster name, ignoring case', 'EU', ['prod-eu-1', 'dev-eu']],
    ['a workload name', 'recommender', ['prod-eu-1']],
    ['a policy name', 'web-3', ['dev-eu', 'edge-ap']],
    ['an Istio policy name', 'cart-callers', ['prod-eu-1']],
    ['nothing any cluster has', 'zzz', []],
  ])('keeps the clusters matching %s', (_name, query, expected) => {
    expect([PROD, DEV, EDGE, CONNECTING].filter((c) => matchesSearch(c, query)).map((c) => c.name)).toStrictEqual(expected);
  });
});

describe('emptyTableText', () => {
  // What the cluster table says when it lists no cluster. A search of only spaces is no search, as matchesSearch reads
  // it, so the table says netatlas reads none; only a search made can match no cluster.
  it.each<[string, string, string]>([
    ['no search', '', 'netatlas reads no cluster yet.'],
    ['a search of only spaces', '  ', 'netatlas reads no cluster yet.'],
    ['a search made', 'zzz', 'No cluster matches the search.'],
  ])('with %s, says what the empty table means', (_name, query, expected) => {
    expect(emptyTableText(query)).toBe(expected);
  });
});

describe('addedActions', () => {
  // The actions on the overview's row of a cluster added on the page, or of a values entry waiting to be added there: Set
  // it up again where the cluster has a setup note or a renewal note, Add it where it has no record yet, and Remove where
  // it has a record to remove, whatever that record is: one this release reads, one an earlier release kept, or one whose
  // token expired. A person not in login.proxy.writers, whom the server refuses to add, set up again or remove a cluster,
  // is offered none. Both notes are given, so which of them asks for Set it up again is decided here, where a row sees it.
  const RENEWAL_NOTE =
    'netatlas could not renew its token in atlas-b: the API server answered 403. The token stops working at 2026-12-03 00:00 UTC. Set it up again: paste a kubeconfig for atlas-b.';
  it.each<[string, boolean, { setupNote?: string; renewalNote?: string }, boolean, { setUpAgain: boolean; addOnPage: boolean; remove: boolean }]>([
    ['an entry with no record yet, to a writer', false, {}, true, { setUpAgain: false, addOnPage: true, remove: false }],
    ['a cluster with a setup note, to a writer', true, { setupNote: 'a note' }, true, { setUpAgain: true, addOnPage: false, remove: true }],
    ['a cluster with no note, to a writer', true, {}, true, { setUpAgain: false, addOnPage: false, remove: true }],
    [
      'a record netatlas 0.5.1 kept, with its setup note, to a writer',
      true,
      { setupNote: 'Set it up again: paste a kubeconfig for atlas-b. Until then netatlas does not read atlas-b.' },
      true,
      { setUpAgain: true, addOnPage: false, remove: true },
    ],
    [
      'a record whose token expired while netatlas was stopped, with its setup note, to a writer',
      true,
      { setupNote: "netatlas's token in atlas-b expired while netatlas was stopped. Set it up again: paste a kubeconfig for atlas-b." },
      true,
      { setUpAgain: true, addOnPage: false, remove: true },
    ],
    // A renewal note ends by asking for Set it up again, as a setup note does, so the row offers it.
    ['a cluster whose renewal failed, with its renewal note and no setup note, to a writer', true, { renewalNote: RENEWAL_NOTE }, true, { setUpAgain: true, addOnPage: false, remove: true }],
    ['a cluster whose renewal failed, with its renewal note, to a person not in the writers', true, { renewalNote: RENEWAL_NOTE }, false, { setUpAgain: false, addOnPage: false, remove: false }],
    ['a cluster with a setup note, to a person not in the writers', true, { setupNote: 'a note' }, false, { setUpAgain: false, addOnPage: false, remove: false }],
    ['an entry with no record yet, to a person not in the writers', false, {}, false, { setUpAgain: false, addOnPage: false, remove: false }],
  ])('offers on %s', (_name, hasRecord, notes, writes, expected) => {
    expect(addedActions(hasRecord, notes, writes)).toStrictEqual(expected);
  });
});

// A workload open except through its waypoint still counts as open: calls straight to its pods meet no policy. The
// open item says how many of the open workloads are so. Here recommender, its policy at its waypoint; the waypoint and
// coredns are open too.
it('names the open workloads that are open except through their waypoint', () => {
  const rows = overviewRows([snapshotOf(withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE))]);
  const [row] = rows;
  expect({ open: row?.kind === 'reachable' ? row.open : undefined, items: needsAttention(rows).filter((i) => i.title === 'Open workloads') }).toStrictEqual({
    open: 3,
    items: [
      {
        title: 'Open workloads',
        text: '3 workloads in 1 cluster are open: nothing restricts who may call them. 1 of them is open except through its waypoint: a policy at its waypoint decides the calls that pass the waypoint, and every other call skips it.',
      },
    ],
  });
});

// The sentence holds for every waypoint, whether it takes calls to Services alone or calls to pods too: which calls pass
// it the workload's panel says. Here the same cluster twice, each with recommender open except through its waypoint.
it('names the open workloads that are open except through their waypoints, in several clusters', () => {
  const resources = withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE);
  const rows = overviewRows([snapshotOf(resources, 'prod-eu-1'), snapshotOf(resources, 'dev-eu')]);

  expect(needsAttention(rows).filter((i) => i.title === 'Open workloads')).toStrictEqual([
    {
      title: 'Open workloads',
      text: "6 workloads in 2 clusters are open: nothing restricts who may call them. Most are in prod-eu-1 (3). 2 of them are open except through their waypoints: a policy at each one's waypoint decides the calls that pass it, and every other call skips it.",
    },
  ]);
});
