import { describe, expect, it } from 'vitest';
import { NOW, PROD } from './fixtures/clusters';
import { about, DATA, recordIn, renamed, withCounts, withLabel, withLoaded, withoutAnnotation, withoutLabel, withStatus } from './fixtures/findings';
import pgApp from './fixtures/kubescape/vulnerabilitymanifestsummaries.payments-postgres-no-findings.get.json';
import recApp from './fixtures/kubescape/vulnerabilitymanifestsummaries.shop-recommender-app.get.json';
import recAppListItem from './fixtures/kubescape/vulnerabilitymanifestsummaries.shop-recommender-app.list-item.json';
import recInit from './fixtures/kubescape/vulnerabilitymanifestsummaries.shop-recommender-init-container.get.json';
import recProxy from './fixtures/kubescape/vulnerabilitymanifestsummaries.shop-recommender-istio-proxy.get.json';
import netpolScan from './fixtures/kubescape/workloadconfigurationscans.networkpolicy.get.json';
import wcssNamespace from './fixtures/kubescape/workloadconfigurationscansummaries.namespace-default.fullspec-list-item.json';
import wcssRbac from './fixtures/kubescape/workloadconfigurationscansummaries.rbac-record.get.json';
import wcssCart from './fixtures/kubescape/workloadconfigurationscansummaries.shop-cart.get.json';
import wcssRec from './fixtures/kubescape/workloadconfigurationscansummaries.shop-recommender.get.json';
import wcssRecListItem from './fixtures/kubescape/workloadconfigurationscansummaries.shop-recommender.list-item.json';
import { RECOMMENDER_ANY_CALLER, SHOP, WITH_ISTIOD, withPolicies } from './fixtures/shop';
import {
  clusterFindings,
  containersScanned,
  containersScannedNote,
  EMPTIED_REASON,
  findingsFilter,
  findingsGroups,
  findingsMore,
  legendFindings,
  noOtherText,
  noWorkloadText,
  openAndVulnerableIds,
  otherRows,
  panelFindings,
  unreadBanner,
  withoutResultsNotes,
  type ClusterFindings,
  type ContainerFindings,
  type LegendFindings,
  type NamespaceGroup,
  type PanelFindings,
  type SideWithoutResults,
  type UnreadBanner,
  type VulnerabilitySide,
  type WithoutResultsNote,
} from './findings';
import type { FindingsSnapshot } from './findings-status';
import { findingsData, type Counts, type FindingsData, type Loaded } from './kubescape';
import { groupLoadedCell, type LoadedSide } from './loaded';
import type { ClusterResources } from './types';

const CONTAINER = 'kubescape.io/workload-container-name';

/** A row's open flag and its two sides. */
const side = (f: ClusterFindings, name: string) => {
  const r = f.rows.find((x) => x.name === name);
  return r && { open: r.open, vulnerabilities: r.vulnerabilities, controls: r.controls };
};

const recommender = (f: ClusterFindings) => f.rows.find((r) => r.name === 'recommender');

const REC = 'shop/Deployment/recommender';
const POSTGRES = 'payments/Deployment/postgres';
/** The list of the packages recommender's app loaded, kept in Kubescape's namespace under the container's own name. */
const LOADED_LIST = { namespace: 'kubescape', name: 'replicaset-recommender-587c8cb65-app-c9f7-1aac' };

/** SHOP with recommender's one pod replaced by one pod for each list of containers. */
function recommenderWith(...pods: readonly (readonly string[])[]): ClusterResources {
  const pod = SHOP.pods.find((p) => p.workload.name === 'recommender');
  if (!pod) throw new Error('SHOP has no recommender pod');
  return { ...SHOP, pods: [...SHOP.pods.filter((p) => p !== pod), ...pods.map((containers, i) => ({ ...pod, name: `${pod.name}-${i}`, containers }))] };
}

const RBAC_LABELS = ['kubescape.io/rbac-resource', 'kubescape.io/role-name', 'kubescape.io/role-namespace', 'kubescape.io/rolebinding-name', 'kubescape.io/rolebinding-namespace'];

/** The RBAC record without its RBAC labels, in istio-system, named serviceaccount-istiod: the ServiceAccount's own scan. */
function asOwnScan(rbac: typeof wcssRbac): unknown {
  const labels = Object.fromEntries(Object.entries(rbac.metadata.labels).filter(([k]) => !RBAC_LABELS.includes(k)));
  return { ...rbac, metadata: { ...rbac.metadata, namespace: 'istio-system', name: 'serviceaccount-istiod', labels } };
}

describe('clusterFindings', () => {
  it.each<[string, string, ReturnType<typeof side>]>([
    [
      'recommender',
      'recommender',
      {
        open: true,
        vulnerabilities: { kind: 'counts', counts: { critical: 0, high: 9, medium: 3, low: 0, other: 0 }, scannedAt: '2026-11-28T13:53:22.000Z', unscanned: [] },
        controls: { kind: 'counts', counts: { critical: 0, high: 9, medium: 10, low: 6, other: 0 }, scannedAt: '2026-11-28T13:57:06.282Z' },
      },
    ],
    [
      'postgres, a real zero',
      'postgres',
      {
        open: false,
        vulnerabilities: { kind: 'counts', counts: { critical: 0, high: 0, medium: 0, low: 0, other: 0 }, scannedAt: '2026-11-28T13:53:22.000Z', unscanned: [] },
        controls: { kind: 'counts', counts: { critical: 0, high: 8, medium: 8, low: 6, other: 0 }, scannedAt: '2026-11-28T14:53:54.958Z' },
      },
    ],
    [
      'cart, results on one side only',
      'cart',
      { open: false, vulnerabilities: { kind: 'not-scanned' }, controls: { kind: 'counts', counts: { critical: 0, high: 8, medium: 8, low: 6, other: 0 }, scannedAt: '2026-11-28T14:52:39.882Z' } },
    ],
    ['frontend, not scanned', 'frontend', { open: false, vulnerabilities: { kind: 'not-scanned' }, controls: { kind: 'not-scanned' } }],
  ])('row %#: %s', (_n, name, expected) => expect(side(clusterFindings(SHOP, DATA), name)).toStrictEqual(expected));

  // A result joins a row when its labels name the row's namespace, kind and name, it is stored in that
  // namespace, it is ready, and its container is one of the row's.
  it.each<[string, FindingsData, VulnerabilitySide, ClusterResources?]>([
    ['an emptied summary is cannot-read, never 0', findingsData([recAppListItem], []), { kind: 'cannot-read' }],
    // Its labels name recommender's app container, so the row says so rather than not scanned.
    ['a summary netatlas cannot read is cannot-read', findingsData([withoutAnnotation(recApp, 'kubescape.io/timestamp')], []), { kind: 'cannot-read' }],
    // A sum of some own containers is not the workload's total, so the side names the containers it leaves out.
    [
      'an own container with no result is named beside the counts of the others',
      findingsData([recApp], []),
      { kind: 'counts', counts: { critical: 0, high: 9, medium: 3, low: 0, other: 0 }, scannedAt: '2026-11-28T13:53:22.000Z', unscanned: ['worker'] },
      recommenderWith(['app', 'worker', 'istio-init', 'istio-proxy']),
    ],
    ['an unsupported-schema result is not a scan', findingsData([withStatus(recApp, 'unsupported-schema')], []), { kind: 'not-scanned' }],
    ["a renamed container's old result is left out", findingsData([withLabel(recApp, CONTAINER, 'old-app')], []), { kind: 'not-scanned' }],
    ["Istio's containers alone are not the workload's", findingsData([recInit, recProxy], []), { kind: 'not-scanned' }],
    [
      "an emptied result of Istio's container leaves the workload's own counts",
      findingsData([recApp, renamed(withLabel(recAppListItem, CONTAINER, 'istio-proxy'), 'deployment-recommender-istio-proxy')], []),
      { kind: 'counts', counts: { critical: 0, high: 9, medium: 3, low: 0, other: 0 }, scannedAt: '2026-11-28T13:53:22.000Z', unscanned: [] },
    ],
    ['a result about another kind of workload of the same name is left out', findingsData([withLabel(recApp, 'kubescape.io/workload-kind', 'statefulset')], []), { kind: 'not-scanned' }],
    ['a result about a workload of the same name in another namespace is left out', findingsData([about(recApp, 'payments', 'recommender')], []), { kind: 'not-scanned' }],
    ["a result stored outside the workload's namespace is left out", findingsData([recordIn(recApp, 'kubescape')], []), { kind: 'not-scanned' }],
    // istio-proxy's result relabelled as app's: a second result for one container, scanned later.
    [
      'of two results for one container the newer counts',
      findingsData([recApp, withLabel(recProxy, CONTAINER, 'app')], []),
      { kind: 'counts', counts: { critical: 0, high: 8, medium: 197, low: 10, other: 4 }, scannedAt: '2026-11-28T14:14:59.000Z', unscanned: [] },
    ],
    [
      'two own containers add up, at the newer scan of the two',
      findingsData([recApp, withLabel(recProxy, CONTAINER, 'worker')], []),
      { kind: 'counts', counts: { critical: 0, high: 17, medium: 200, low: 10, other: 4 }, scannedAt: '2026-11-28T14:14:59.000Z', unscanned: [] },
      recommenderWith(['app', 'worker', 'istio-init', 'istio-proxy']),
    ],
    [
      "a container of the workload's other pod is its own too",
      findingsData([withLabel(recProxy, CONTAINER, 'worker')], []),
      { kind: 'counts', counts: { critical: 0, high: 8, medium: 197, low: 10, other: 4 }, scannedAt: '2026-11-28T14:14:59.000Z', unscanned: ['app'] },
      recommenderWith(['app', 'istio-init', 'istio-proxy'], ['worker', 'istio-init', 'istio-proxy']),
    ],
  ])("recommender's vulnerabilities %#: %s", (_n, data, expected, r = SHOP) => expect(recommender(clusterFindings(r, data))?.vulnerabilities).toStrictEqual(expected));

  it.each<[string, FindingsData]>([
    ['an emptied summary', findingsData([], [wcssRecListItem])],
    ['a summary netatlas cannot read', findingsData([], [withoutAnnotation(wcssRec, 'kubescape.io/report-created-at')])],
  ])("recommender's controls are cannot-read, never 0 %#: %s", (_n, data) => expect(recommender(clusterFindings(SHOP, data))?.controls).toStrictEqual({ kind: 'cannot-read' }));

  /** Each of recommender's containers, its own and then Istio's, with its state. */
  const containerStates = (data: FindingsData) => {
    const r = recommender(clusterFindings(SHOP, data));
    return [...(r?.containers ?? []), ...(r?.istio ?? [])].map((c: ContainerFindings) => [c.container, c.state]);
  };

  it.each<[string, FindingsData, unknown[]]>([
    [
      "Istio's containers apart, with their own counts",
      DATA,
      [
        ['app', { kind: 'counts', counts: { critical: 0, high: 9, medium: 3, low: 0, other: 0 }, scannedAt: '2026-11-28T13:53:22.000Z' }],
        ['istio-init', { kind: 'counts', counts: { critical: 0, high: 8, medium: 197, low: 10, other: 4 }, scannedAt: '2026-11-28T13:53:22.000Z' }],
        ['istio-proxy', { kind: 'counts', counts: { critical: 0, high: 8, medium: 197, low: 10, other: 4 }, scannedAt: '2026-11-28T14:14:59.000Z' }],
      ],
    ],
    // The figure above says cannot read, so the card under it must not say not scanned.
    [
      "an own container's emptied summary",
      findingsData([recAppListItem], []),
      [
        ['app', { kind: 'cannot-read' }],
        ['istio-init', { kind: 'not-scanned' }],
        ['istio-proxy', { kind: 'not-scanned' }],
      ],
    ],
    [
      "an Istio container's summary netatlas cannot read",
      findingsData([recApp, withLabel(withoutAnnotation(recApp, 'kubescape.io/timestamp') as typeof recApp, CONTAINER, 'istio-proxy')], []),
      [
        ['app', { kind: 'counts', counts: { critical: 0, high: 9, medium: 3, low: 0, other: 0 }, scannedAt: '2026-11-28T13:53:22.000Z' }],
        ['istio-init', { kind: 'not-scanned' }],
        ['istio-proxy', { kind: 'cannot-read' }],
      ],
    ],
  ])("recommender's containers %#: %s", (_n, data, expected) => expect(containerStates(data)).toStrictEqual(expected));

  // A container's loaded side is its summary's as read, so what Kubescape did not give stays not known; a container
  // with no counts has none to give.
  it.each<[string, FindingsData, Loaded | null]>([
    ["a container keeps its summary's loaded side", DATA, { kind: 'not-known' }],
    [
      "a container keeps its summary's loaded counts",
      findingsData([withLoaded(recApp, { high: 8, medium: 2 }, LOADED_LIST)], []),
      { kind: 'counts', counts: { critical: 0, high: 8, medium: 2, low: 0, other: 0 }, manifest: LOADED_LIST },
    ],
    ['a container without counts has no loaded side', findingsData([recAppListItem], []), null],
  ])("recommender's app, loaded %#: %s", (_n, data, expected) => expect(recommender(clusterFindings(SHOP, data))?.containers.find((c) => c.container === 'app')?.loaded).toStrictEqual(expected));

  it.each<[string, FindingsData, [ClusterFindings['totals'], string[], string | null]]>([
    [
      'the shop and payments',
      DATA,
      [{ vulnerabilities: { critical: 0, high: 9, medium: 3, low: 0, other: 0 }, controls: { critical: 0, high: 25, medium: 26, low: 18, other: 0 } }, [REC], '2026-11-28T14:53:54.958Z'],
    ],
    [
      "Istio's scans count for the newest scan",
      findingsData([recApp, recProxy], [wcssRec]),
      [{ vulnerabilities: { critical: 0, high: 9, medium: 3, low: 0, other: 0 }, controls: { critical: 0, high: 9, medium: 10, low: 6, other: 0 } }, [REC], '2026-11-28T14:14:59.000Z'],
    ],
    [
      'a result that is not a scan is not the newest scan',
      findingsData([recApp, withStatus(recProxy, 'unsupported-schema')], [wcssRec]),
      [{ vulnerabilities: { critical: 0, high: 9, medium: 3, low: 0, other: 0 }, controls: { critical: 0, high: 9, medium: 10, low: 6, other: 0 } }, [REC], '2026-11-28T13:57:06.282Z'],
    ],
    // recommender is open, with high findings in Istio's containers and high failed controls only.
    [
      "only a workload's own vulnerabilities make it open and vulnerable",
      findingsData([recInit, recProxy, pgApp], [wcssRec]),
      [{ vulnerabilities: { critical: 0, high: 0, medium: 0, low: 0, other: 0 }, controls: { critical: 0, high: 9, medium: 10, low: 6, other: 0 } }, [], '2026-11-28T14:14:59.000Z'],
    ],
    [
      'a workload that is not open is not counted',
      findingsData([about(recApp, 'shop', 'cart')], [wcssCart]),
      [{ vulnerabilities: { critical: 0, high: 9, medium: 3, low: 0, other: 0 }, controls: { critical: 0, high: 8, medium: 8, low: 6, other: 0 } }, [], '2026-11-28T14:52:39.882Z'],
    ],
    // recommender is open, and its own container's result counted with no critical and no high finding.
    [
      'medium and low vulnerabilities do not make a workload open and vulnerable',
      findingsData([withCounts(recApp, { critical: 0, high: 0 })], []),
      [{ vulnerabilities: { critical: 0, high: 0, medium: 3, low: 0, other: 0 }, controls: { critical: 0, high: 0, medium: 0, low: 0, other: 0 } }, [], '2026-11-28T13:53:22.000Z'],
    ],
    ['nothing read', findingsData([], []), [{ vulnerabilities: { critical: 0, high: 0, medium: 0, low: 0, other: 0 }, controls: { critical: 0, high: 0, medium: 0, low: 0, other: 0 } }, [], null]],
  ])('sums the workloads, names the open and vulnerable, and names the newest scan %#: %s', (_n, data, expected) => {
    const f = clusterFindings(SHOP, data);
    expect([f.totals, [...openAndVulnerableIds(f)], f.newestScan]).toStrictEqual(expected);
  });

  it('lists the records it cannot read with their reasons, emptied and unreadable alike', () =>
    expect(clusterFindings(SHOP, findingsData([recAppListItem, withoutLabel(recInit, 'kubescape.io/workload-name')], [wcssRecListItem])).unread).toStrictEqual([
      { side: 'controls', record: { namespace: 'shop', name: 'deployment-recommender' }, reason: EMPTIED_REASON },
      { side: 'vulnerabilities', record: { namespace: 'shop', name: 'deployment-recommender-app' }, reason: EMPTIED_REASON },
      { side: 'vulnerabilities', record: { namespace: 'shop', name: 'deployment-recommender-istio-init' }, reason: 'it has no kubescape.io/workload-name label' },
    ]));

  it('names the emptied reason as the banner lists it', () => expect(EMPTIED_REASON).toBe("Kubescape's API answered it without its results"));

  // The banner says only what holds for every record it lists: none is counted, whatever it is about.
  it.each<[string, FindingsData, UnreadBanner | null]>([
    ['every record read', DATA, null],
    [
      'one record netatlas cannot read',
      findingsData([withoutAnnotation(recApp, 'kubescape.io/timestamp')], []),
      {
        text: "netatlas could not read 1 of Kubescape's results, so it is not counted.",
        lines: ['shop/deployment-recommender-app (vulnerabilities): it has no kubescape.io/timestamp annotation in seconds'],
      },
    ],
    [
      'emptied and unreadable records on both sides',
      findingsData([recAppListItem, withoutLabel(recInit, 'kubescape.io/workload-name')], [wcssRecListItem]),
      {
        text: "netatlas could not read 3 of Kubescape's results, so none of them is counted.",
        lines: [
          "shop/deployment-recommender (configuration): Kubescape's API answered it without its results",
          "shop/deployment-recommender-app (vulnerabilities): Kubescape's API answered it without its results",
          'shop/deployment-recommender-istio-init (vulnerabilities): it has no kubescape.io/workload-name label',
        ],
      },
    ],
    [
      'a record with no name',
      findingsData([{ metadata: {} }], []),
      { text: "netatlas could not read 1 of Kubescape's results, so it is not counted.", lines: ['A result with no name (vulnerabilities): it has no metadata.namespace or no metadata.name'] },
    ],
  ])('the banner over results netatlas cannot read %#: %s', (_n, data, expected) => expect(unreadBanner(clusterFindings(SHOP, data))).toStrictEqual(expected));

  // A sum of some own containers is shown as such: the row says how many were scanned, the page also names the others.
  it.each<[string, FindingsData, ClusterResources, [string | null, string | null]]>([
    ['every own container scanned', DATA, SHOP, [null, null]],
    ['one of two scanned', findingsData([recApp], []), recommenderWith(['app', 'worker', 'istio-init', 'istio-proxy']), ['1 of 2 containers scanned', '1 of 2 containers scanned, not worker']],
    [
      'one of three scanned',
      findingsData([recApp], []),
      recommenderWith(['app', 'worker', 'cron', 'istio-init', 'istio-proxy']),
      ['1 of 3 containers scanned', '1 of 3 containers scanned, not worker and cron'],
    ],
    ['none scanned', findingsData([], []), recommenderWith(['app', 'worker']), [null, null]],
  ])("recommender's containers scanned %#: %s", (_n, data, r, expected) => {
    const row = recommender(clusterFindings(r, data));
    expect(row && [containersScanned(row), containersScannedNote(row)]).toStrictEqual(expected);
  });

  it("an RBAC record and its ServiceAccount's own scan are two rows of Other resources, and join no workload", () => {
    const f = clusterFindings(WITH_ISTIOD, findingsData([], [wcssRbac, asOwnScan(wcssRbac)]));
    expect([f.other.map((o) => [o.record.namespace, o.record.name, o.rbac?.binding ?? null]), f.rows.find((r) => r.name === 'istiod')?.controls]).toStrictEqual([
      [
        ['istio-system', 'serviceaccount-istiod', null],
        ['kubescape', 'serviceaccount-istiod-role-istiod-rolebinding-istiod', 'istio-system/istiod'],
      ],
      { kind: 'not-scanned' },
    ]);
  });

  // An RBAC record is kept in Kubescape's namespace, but it is about its ServiceAccount, and is listed under that one's;
  // a Namespace is cluster-wide, so it is listed under none.
  it('an Other resource is listed under the namespace of what it is about, an RBAC record under its ServiceAccount', () =>
    expect(clusterFindings(WITH_ISTIOD, findingsData([], [wcssRbac, netpolScan, wcssNamespace])).other.map((o) => [o.kind, o.namespace, o.name])).toStrictEqual([
      ['Namespace', null, 'default'],
      ['ServiceAccount', 'istio-system', 'istiod'],
      ['NetworkPolicy', 'shop', 'cart-allow'],
    ]));
});

describe('withoutResults', () => {
  const PODS_FORBIDDEN: ClusterResources = { ...SHOP, pods: [], readErrors: [{ kind: 'pods', reason: 'forbidden' }] };

  it.each<[string, FindingsData, SideWithoutResults[], ClusterResources?]>([
    ['both sides counted', DATA, []],
    ['no vulnerability record', findingsData([], [wcssRec]), [{ side: 'vulnerabilities', state: 'none' }]],
    ['no configuration record', findingsData([recApp], []), [{ side: 'controls', state: 'none' }]],
    // Waiting for a scan cannot fix a record netatlas cannot read, so the side says cannot read, not no results yet.
    ['only an emptied vulnerability record', findingsData([recAppListItem], [wcssRec]), [{ side: 'vulnerabilities', state: 'cannot-read' }]],
    ['only a vulnerability record that joins no workload and cannot be read', findingsData([withoutLabel(recApp, 'kubescape.io/workload-name')], [wcssRec]), [{ side: 'vulnerabilities', state: 'cannot-read' }]],
    // An RBAC record is an Other resource, so it counts for no workload's failed controls.
    [
      'nothing counted on either side',
      findingsData([], [wcssRbac]),
      [
        { side: 'vulnerabilities', state: 'none' },
        { side: 'controls', state: 'none' },
      ],
    ],
    // Without the pods there is no workload to join a result to.
    [
      'the pods cannot be read',
      DATA,
      [
        { side: 'vulnerabilities', state: 'cannot-read' },
        { side: 'controls', state: 'cannot-read' },
      ],
      PODS_FORBIDDEN,
    ],
  ])('sides without results %#: %s', (_n, data, expected, r = SHOP) => expect(clusterFindings(r, data).withoutResults).toStrictEqual(expected));

  // Waiting for a scan cannot fix a result netatlas cannot read, so that note says which it is; without the pods the table says why, so no side has a note.
  it.each<[string, FindingsData, WithoutResultsNote[], ClusterResources?]>([
    ['both sides counted', DATA, []],
    ['no configuration record', findingsData([recApp], []), [{ side: 'controls', state: 'none', text: 'Kubescape has no configuration results yet.' }]],
    ['no vulnerability record', findingsData([], [wcssRec]), [{ side: 'vulnerabilities', state: 'none', text: 'Kubescape has no vulnerability results yet.' }]],
    [
      'only an emptied vulnerability record',
      findingsData([recAppListItem], [wcssRec]),
      [{ side: 'vulnerabilities', state: 'cannot-read', text: 'Kubescape has vulnerability results that netatlas cannot read.' }],
    ],
    ['only an emptied configuration record', findingsData([recApp], [wcssRecListItem]), [{ side: 'controls', state: 'cannot-read', text: 'Kubescape has configuration results that netatlas cannot read.' }]],
    ['the pods cannot be read', DATA, [], PODS_FORBIDDEN],
  ])('notes for the sides without results %#: %s', (_n, data, expected, r = SHOP) => expect(withoutResultsNotes(r, clusterFindings(r, data))).toStrictEqual(expected));

  // The number is of the workloads listed before the filters: a table without rows that had some has had them taken
  // away by the filters, which the Workloads page shares with this one.
  it.each<[string, ClusterResources, number, string]>([
    ['workloads the filters leave out', SHOP, 3, 'No workload matches these filters.'],
    ['no pod', { ...SHOP, pods: [] }, 0, 'No pod runs in this cluster, so it has no workload to list.'],
    ['the pods cannot be read', PODS_FORBIDDEN, 0, "Cannot read Pods: netatlas's role does not allow it. Without them, no workload can be listed."],
  ])('why the Findings table is empty %#: %s', (_n, r, listed, expected) => expect(noWorkloadText(r, listed)).toBe(expected));
});

// The count of rows a filter leaves may be short while some of Kubescape's results are not read, or Kubescape is not
// answering and the rows are those read last.
describe('whether the findings listed may be more', () => {
  const read = (data: FindingsData): FindingsSnapshot => ({ state: 'read', at: NOW, data });
  const NOT_ANSWERING = (data: FindingsData): FindingsSnapshot => ({ state: 'unavailable', since: NOW, reason: 'timed out', last: { at: NOW, data } });
  const ONE_UNREADABLE = findingsData([withoutAnnotation(recApp, 'kubescape.io/timestamp')], []);
  const EMPTIED = findingsData([recAppListItem], []);

  it.each<[string, FindingsSnapshot, FindingsData, boolean]>([
    ['every result read', read(DATA), DATA, false],
    ['one result netatlas cannot read', read(ONE_UNREADABLE), ONE_UNREADABLE, true],
    ['an emptied result netatlas cannot read', read(EMPTIED), EMPTIED, true],
    ['Kubescape not answering, the last findings every result read', NOT_ANSWERING(DATA), DATA, true],
  ])('%s', (_case, snapshot, data, expected) => {
    expect(findingsMore(snapshot, clusterFindings(SHOP, data))).toBe(expected);
  });
});

describe('panelFindings', () => {
  const read = (data: FindingsData): FindingsSnapshot => ({ state: 'read', at: NOW, data });
  const RECOMMENDER_LINES = ['Vulnerabilities: 0 critical, 9 high', 'Failed controls: 0 critical, 9 high'];

  it.each<[string, FindingsSnapshot | undefined, string, PanelFindings]>([
    ['read, both sides counted', read(DATA), REC, { state: null, readAt: null, lines: RECOMMENDER_LINES }],
    ['read, one side not scanned', read(DATA), 'shop/Deployment/cart', { state: null, readAt: null, lines: ['Vulnerabilities: not scanned', 'Failed controls: 0 critical, 8 high'] }],
    ['read, an emptied summary', read(findingsData([recAppListItem], [])), REC, { state: null, readAt: null, lines: ['Vulnerabilities: cannot read', 'Failed controls: not scanned'] }],
    ['no Kubescape source yet', undefined, REC, { state: 'reading Kubescape', readAt: null, lines: [] }],
    ['not installed', { state: 'not-installed', since: NOW }, REC, { state: 'Kubescape is not installed', readAt: null, lines: [] }],
    ['forbidden', { state: 'forbidden', since: NOW }, REC, { state: "may not read Kubescape's results", readAt: null, lines: [] }],
    ['not answering, nothing read before', { state: 'unavailable', since: NOW, reason: 'timed out', last: null }, REC, { state: 'Kubescape is not answering', readAt: null, lines: [] }],
    // The map marks the open and vulnerable from the last findings read, so the panel shows those findings too, with the time they were read.
    [
      'not answering, with the last findings read',
      { state: 'unavailable', since: NOW, reason: 'timed out', last: { at: new Date('2026-11-28T14:01:00.000Z'), data: DATA } },
      REC,
      { state: 'Kubescape is not answering', readAt: '2026-11-28T14:01:00.000Z', lines: RECOMMENDER_LINES },
    ],
  ])("a workload's findings in the map's panel %#: %s", (_n, findings, id, expected) => expect(panelFindings({ ...PROD, findings }, id)).toStrictEqual(expected));

  // A legend line for a mark no workload can carry would read as "none is vulnerable".
  it.each<[string, FindingsSnapshot | undefined, LegendFindings]>([
    ['read', read(DATA), { kind: 'marks' }],
    ['no Kubescape source yet', undefined, { kind: 'none', text: 'No workload is marked open and vulnerable yet: netatlas is reading Kubescape.' }],
    ['not installed', { state: 'not-installed', since: NOW }, { kind: 'none', text: 'No workload is marked open and vulnerable: Kubescape is not installed in this cluster.' }],
    ['forbidden', { state: 'forbidden', since: NOW }, { kind: 'none', text: "No workload is marked open and vulnerable: netatlas may not read Kubescape's results here." }],
    ['not answering, nothing read before', { state: 'unavailable', since: NOW, reason: 'timed out', last: null }, { kind: 'none', text: 'No workload is marked open and vulnerable: Kubescape is not answering.' }],
    [
      'not answering, with the last findings read',
      { state: 'unavailable', since: NOW, reason: 'timed out', last: { at: new Date('2026-11-28T14:01:00.000Z'), data: DATA } },
      { kind: 'old', text: 'Kubescape is not answering; the marks are from the findings read at', readAt: '2026-11-28T14:01:00.000Z' },
    ],
  ])("the maps' legend of the open and vulnerable mark %#: %s", (_n, findings, expected) => expect(legendFindings({ ...PROD, findings })).toStrictEqual(expected));
});

describe('findingsGroups', () => {
  /** The names of the shop group's rows, in order. */
  const shopRows = (groups: readonly NamespaceGroup[]) => groups.find((g) => g.namespace === 'shop')?.rows.map((r) => r.name) ?? [];

  it.each<[string, Record<string, string>, string[], FindingsData?]>([
    ['all, most severe first, not scanned last', {}, ['recommender', 'cart', 'frontend']],
    ['open only', { open: '1' }, ['recommender']],
    ['high and above in vulnerabilities', { severity: 'high', side: 'vulnerabilities' }, ['recommender']],
    ['high and above on either side', { severity: 'high' }, ['recommender', 'cart']],
    ['scanned only', { scanned: '1' }, ['recommender', 'cart']],
    ['a search', { q: 'CART' }, ['cart']],
    // recommender has no low vulnerability, only higher ones.
    ['low and above in vulnerabilities', { severity: 'low', side: 'vulnerabilities' }, ['recommender']],
    ['an unknown severity and side keep every row', { severity: 'severe', side: 'sideways' }, ['recommender', 'cart', 'frontend']],
    // frontend's failed controls (9 high, 10 medium) outrank recommender's vulnerabilities (9 high, 3 medium),
    // which outrank cart's failed controls (8 high): neither side alone gives this order.
    ['the two sides added', {}, ['frontend', 'recommender', 'cart'], findingsData([recApp], [wcssCart, about(wcssRec, 'shop', 'frontend')])],
    // cart's 8 high and 197 medium add up to more findings than recommender's 9 high and 3 medium.
    ['by critical, then high, medium and low, not by their sum', {}, ['recommender', 'cart', 'frontend'], findingsData([recApp, withLabel(about(recProxy, 'shop', 'cart'), CONTAINER, 'app')], [])],
  ])('shop rows %#: %s', (_n, params, expected, data = DATA) => expect(shopRows(findingsGroups(clusterFindings(SHOP, data), findingsFilter(params)))).toStrictEqual(expected));

  // A NetworkPolicy whose rule lets any caller in on every port restricts no caller, so recommender stays open.
  it('keeps a workload a NetworkPolicy lets any caller into in Open only, and open and vulnerable', () => {
    const f = clusterFindings(withPolicies(SHOP, RECOMMENDER_ANY_CALLER), DATA);
    expect([shopRows(findingsGroups(f, findingsFilter({ open: '1' }))), [...openAndVulnerableIds(f)]]).toStrictEqual([['recommender'], [REC]]);
  });

  type GroupSums = [string, number, number, Counts | null, Counts | null, string[]];

  const groupSums = (groups: readonly NamespaceGroup[]) => groups.map((g): GroupSums => [g.namespace, g.workloads, g.open, g.vulnerabilities, g.controls, g.rows.map((r) => r.name)]);

  const PAYMENTS: GroupSums = ['payments', 2, 0, { critical: 0, high: 0, medium: 0, low: 0, other: 0 }, { critical: 0, high: 8, medium: 8, low: 6, other: 0 }, ['postgres', 'api']];
  const INGRESS: GroupSums = ['ingress', 1, 0, null, null, ['gateway']];

  it.each<[string, Record<string, string | string[]>, GroupSums[]]>([
    [
      'every namespace, most severe first, the namespaces without results last',
      {},
      [
        ['shop', 3, 1, { critical: 0, high: 9, medium: 3, low: 0, other: 0 }, { critical: 0, high: 17, medium: 18, low: 12, other: 0 }, ['recommender', 'cart', 'frontend']],
        PAYMENTS,
        INGRESS,
        ['kube-system', 1, 1, null, null, ['coredns']],
      ],
    ],
    ['one namespace', { ns: 'payments' }, [PAYMENTS]],
    ['two namespaces', { ns: ['payments', 'ingress'] }, [PAYMENTS, INGRESS]],
    // A namespace the filter leaves no row in is left out, and a group's figures are those of the rows listed.
    ['a search', { q: 'CART' }, [['shop', 1, 0, null, { critical: 0, high: 8, medium: 8, low: 6, other: 0 }, ['cart']]]],
  ])('groups %#: %s', (_n, params, expected) => expect(groupSums(findingsGroups(clusterFindings(SHOP, DATA), findingsFilter(params)))).toStrictEqual(expected));

  /** Every row's name, the groups in their order. */
  const names = (groups: readonly NamespaceGroup[]) => groups.flatMap((g) => g.rows.map((r) => r.name));

  /** recommender's loaded side counted and postgres's not known: Kubescape learned one container and not the other. */
  const LOADED = new Map<string, LoadedSide>([
    [REC, { kind: 'counts', counts: { critical: 0, high: 8, medium: 2, low: 0, other: 0 }, unscanned: [], soFar: false }],
    [POSTGRES, { kind: 'not-known' }],
  ]);

  // postgres's image has a real zero, but nothing says which of its packages it loaded: this filter counts it as a row without counts.
  it('only in loaded packages leaves out a workload whose loaded counts are not known', () =>
    expect([{ loaded: '1' }, {}].map((loaded) => names(findingsGroups(clusterFindings(SHOP, DATA), findingsFilter({ side: 'vulnerabilities', scanned: '1', ...loaded }), LOADED)))).toStrictEqual([
      ['recommender'],
      ['recommender', 'postgres'],
    ]));

  // A critical loaded in postgres puts payments first: by every package, shop comes first.
  it('only in loaded packages orders the rows and groups by their loaded counts', () =>
    expect(
      names(
        findingsGroups(
          clusterFindings(SHOP, DATA),
          findingsFilter({ loaded: '1' }),
          new Map<string, LoadedSide>([...LOADED, [POSTGRES, { kind: 'counts', counts: { critical: 1, high: 0, medium: 0, low: 0, other: 0 }, unscanned: [], soFar: false }]]),
        ),
      ),
    ).toStrictEqual(['postgres', 'api', 'recommender', 'cart', 'frontend', 'gateway', 'coredns']));

  it('a group sums its rows\' loaded counts', () =>
    expect(findingsGroups(clusterFindings(SHOP, DATA), findingsFilter({ side: 'vulnerabilities', scanned: '1', loaded: '1' }), LOADED).find((g) => g.namespace === 'shop')?.loaded).toStrictEqual({
      counts: { critical: 0, high: 8, medium: 2, low: 0, other: 0 },
      soFar: false,
    }));

  // recommender's own result, and the same result as cart's own record: shop then has two workloads with vulnerability counts.
  const TWO_SCANNED = findingsData([recApp, recInit, recProxy, renamed(about(recApp, 'shop', 'cart'), 'deployment-cart-app')], [wcssRec, wcssCart]);
  const CART = 'shop/Deployment/cart';
  const counted = (high: number, soFar = false): LoadedSide => ({ kind: 'counts', counts: { critical: 0, high, medium: 0, low: 0, other: 0 }, unscanned: [], soFar });

  // A namespace's Loaded cell sums only when every workload its Vulnerabilities sum counts has loaded counts: a sum of
  // some would read as the namespace's whole. A workload not scanned is in neither sum.
  it.each<[string, FindingsData, [string, LoadedSide][], NamespaceGroup['loaded'], string]>([
    [
      'every scanned workload with loaded counts gives their sum',
      TWO_SCANNED,
      [
        [REC, counted(8)],
        [CART, counted(1)],
      ],
      { counts: { critical: 0, high: 9, medium: 0, low: 0, other: 0 }, soFar: false },
      '0 · 9',
    ],
    ['one counted and one not known gives an empty cell', TWO_SCANNED, [[REC, counted(8)], [CART, { kind: 'not-known' }]], null, ''],
    ['one counted and one not scanned gives the counted one', DATA, [[REC, counted(8)], [CART, { kind: 'not-scanned' }]], { counts: { critical: 0, high: 8, medium: 0, low: 0, other: 0 }, soFar: false }, '0 · 8'],
    ['none with loaded counts gives an empty cell', DATA, [[REC, { kind: 'not-known' }]], null, ''],
    // A sum with counts that can still grow can still grow itself.
    [
      'a sum with a workload still learning is a sum so far',
      TWO_SCANNED,
      [
        [REC, counted(8)],
        [CART, counted(1, true)],
      ],
      { counts: { critical: 0, high: 9, medium: 0, low: 0, other: 0 }, soFar: true },
      '0 · 9 so far',
    ],
  ])("shop's Loaded cell %#: %s", (_n, data, sides, expected, cell) => {
    const shop = findingsGroups(clusterFindings(SHOP, data), findingsFilter({}), new Map(sides)).find((g) => g.namespace === 'shop');
    expect(shop && [shop.loaded, groupLoadedCell(shop.loaded)]).toStrictEqual([expected, cell]);
  });

  // By every package the two have the same vulnerabilities, and recommender's 9 high failed controls put it before cart's 8.
  // With Only in loaded packages, cart's 5 loaded high against recommender's 1 put cart first.
  it('only in loaded packages orders the rows of one namespace by their loaded counts', () =>
    expect(
      findingsGroups(
        clusterFindings(SHOP, TWO_SCANNED),
        findingsFilter({ loaded: '1', ns: 'shop' }),
        new Map([
          [REC, counted(1)],
          [CART, counted(5)],
        ]),
      ).flatMap((g) => g.rows.map((r) => r.name)),
    ).toStrictEqual(['cart', 'recommender', 'frontend']));
});

describe('otherRows', () => {
  // Kubescape's scan of a NetworkPolicy (the full record, read as its summary), a Deployment SHOP does not hold, and
  // the cluster-wide Namespace default.
  const OTHER = findingsData([], [wcssRbac, asOwnScan(wcssRbac), netpolScan, about(wcssCart, 'shop', 'gone'), wcssNamespace]);

  it.each<[string, Record<string, string>, string[]]>([
    // Most severe first, as the workloads are: the Namespace's 2 high outrank the ServiceAccount's 1 high.
    [
      'every other resource, most severe first, the cluster-wide one too, and not the workload with no pod',
      {},
      ['namespace-default', 'serviceaccount-istiod', 'serviceaccount-istiod-role-istiod-rolebinding-istiod', 'networkpolicy-cart-allow'],
    ],
    // A cluster-wide thing is in no namespace, so any namespace chosen leaves it out.
    ['a namespace', { ns: 'shop' }, ['networkpolicy-cart-allow']],
    // An RBAC record is listed under its ServiceAccount's namespace (istio-system), not under the one it is kept in.
    ['the namespace of the ServiceAccount an RBAC record is about', { ns: 'istio-system' }, ['serviceaccount-istiod', 'serviceaccount-istiod-role-istiod-rolebinding-istiod']],
    ['not the namespace an RBAC record is kept in', { ns: 'kubescape' }, []],
    ['high and above among the failed controls', { severity: 'high' }, ['namespace-default', 'serviceaccount-istiod', 'serviceaccount-istiod-role-istiod-rolebinding-istiod']],
    ['a search', { q: 'CART' }, ['networkpolicy-cart-allow']],
  ])('other resources %#: %s', (_n, params, expected) => expect(otherRows(clusterFindings(WITH_ISTIOD, OTHER), findingsFilter(params)).map((o) => o.record.name)).toStrictEqual(expected));

  // "No resource matches these filters" is true only where the filters left some out.
  it.each<[string, FindingsData, string]>([
    ['other resources the filters leave out', OTHER, 'No resource matches these filters.'],
    ['no other resource', findingsData([recApp], [wcssRec]), 'Kubescape has no configuration results about other resources yet.'],
    ['a configuration record netatlas cannot read', findingsData([], [wcssRecListItem]), 'Kubescape has no configuration results about other resources that netatlas can read.'],
  ])('the Other resources table without rows %#: %s', (_n, data, expected) => expect(noOtherText(clusterFindings(WITH_ISTIOD, data))).toBe(expected));

  // A namespace that holds only other resources is one the Namespaces filter can choose too.
  it('lists the namespaces of the workloads and of the other resources', () =>
    expect(clusterFindings(WITH_ISTIOD, findingsData([], [wcssRbac, about(netpolScan, 'policies-only', 'cart-allow')])).namespaces).toStrictEqual([
      'ingress',
      'istio-system',
      'kube-system',
      'payments',
      'policies-only',
      'shop',
    ]));
});

it('findingsFilter opens the Other resources tab from tab=other', () => expect(findingsFilter({ tab: 'other' }).tab).toBe('other'));

it('the filter reads loaded', () => expect([findingsFilter({ loaded: '1' }).loaded, findingsFilter({}).loaded]).toStrictEqual([true, false]));
