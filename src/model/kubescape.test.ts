import { describe, expect, it } from 'vitest';
import page1 from './fixtures/kubescape/vulnerabilitymanifestsummaries.fullspec-list-page1.raw.json';
import noRef from './fixtures/kubescape/vulnerabilitymanifestsummaries.no-manifest-ref.get.json';
import recApp from './fixtures/kubescape/vulnerabilitymanifestsummaries.shop-recommender-app.get.json';
import recAppListItem from './fixtures/kubescape/vulnerabilitymanifestsummaries.shop-recommender-app.list-item.json';
import recInit from './fixtures/kubescape/vulnerabilitymanifestsummaries.shop-recommender-init-container.get.json';
import wcssPg from './fixtures/kubescape/workloadconfigurationscansummaries.payments-postgres.get.json';
import wcssNamespace from './fixtures/kubescape/workloadconfigurationscansummaries.namespace-default.fullspec-list-item.json';
import wcssRbac from './fixtures/kubescape/workloadconfigurationscansummaries.rbac-record.get.json';
import wcssRec from './fixtures/kubescape/workloadconfigurationscansummaries.shop-recommender.get.json';
import wcssRecListItem from './fixtures/kubescape/workloadconfigurationscansummaries.shop-recommender.list-item.json';
import { renamed, withAnnotation, withLoaded, withoutAnnotation, withoutLabel } from './fixtures/findings';
import { findingsData, readConfigSummary, readVulnSummary, type ConfigSummary, type RecordRead, type VulnSummary } from './kubescape';

const FORTIO = 'docker.io-fortio-fortio-1.76.0-sha256-3dd31ddeb4f962a1dae8cc2a0bce62c408ac830c8435bbea51b1e0fd4c8f7181-8f7181';
/** The list of the packages recommender's app loaded, kept in Kubescape's namespace under the container's own name. */
const LOADED_LIST = { namespace: 'kubescape', name: 'replicaset-recommender-587c8cb65-app-c9f7-1aac' };

/** The listed fields of a read record, so a row pins only what it is about; any other result whole. */
function pick<T extends object>(r: RecordRead<T>, keys: readonly string[]): unknown {
  if (r.kind !== 'read') return r;
  return Object.fromEntries(Object.entries(r.value).filter(([k]) => keys.includes(k)));
}

type Control = Readonly<Record<string, unknown>>;

/** The parsed fixture with its controls, as entries in the order they are written, changed by `edit`. */
function withControls(item: { readonly spec: { readonly controls: Readonly<Record<string, Control>> } }, edit: (controls: [string, Control][]) => [string, Control][]): unknown {
  return { ...item, spec: { ...item.spec, controls: Object.fromEntries(edit(Object.entries(item.spec.controls))) } };
}

const without = (control: Control, name: string): Control => Object.fromEntries(Object.entries(control).filter(([k]) => k !== name));

const RECOMMENDER = { namespace: 'shop', kind: 'deployment', name: 'recommender' };
const ISTIOD_ACCOUNT = { namespace: 'istio-system', kind: 'serviceaccount', name: 'istiod' };

describe('readVulnSummary', () => {
  it.each<[string, unknown, RecordRead<VulnSummary>]>([
    [
      'a full summary',
      recApp,
      {
        kind: 'read',
        value: {
          record: { namespace: 'shop', name: 'deployment-recommender-app' },
          subject: { namespace: 'shop', kind: 'deployment', name: 'recommender' },
          container: 'app',
          status: 'ready',
          scannedAt: '2026-11-28T13:53:22.000Z',
          image: 'docker.io/fortio/fortio:1.76.0',
          counts: { critical: 0, high: 9, medium: 3, low: 0, other: 0 },
          manifest: { namespace: 'kubescape', name: FORTIO },
          loaded: { kind: 'not-known' },
        },
      },
    ],
    // A plain LIST answers each summary with zeroed counts and an empty reference: that is not a scan result.
    [
      'the same summary from a plain list is emptied, never zero',
      recAppListItem,
      { kind: 'emptied', record: { namespace: 'shop', name: 'deployment-recommender-app' }, subject: { namespace: 'shop', kind: 'deployment', name: 'recommender' }, container: 'app' },
    ],
    [
      'no workload name label',
      withoutLabel(recApp, 'kubescape.io/workload-name'),
      { kind: 'unreadable', record: { namespace: 'shop', name: 'deployment-recommender-app' }, subject: null, container: null, reason: 'it has no kubescape.io/workload-name label' },
    ],
    // A container always runs in a namespace, so a vulnerability result without one names no workload.
    [
      'no workload namespace label',
      withoutLabel(recApp, 'kubescape.io/workload-namespace'),
      { kind: 'unreadable', record: { namespace: 'shop', name: 'deployment-recommender-app' }, subject: null, container: null, reason: 'it has no kubescape.io/workload-namespace label' },
    ],
    ['not an object', null, { kind: 'unreadable', record: null, subject: null, container: null, reason: 'it is not an object' }],
    // Its labels still name what it is about, so the workload's row can say cannot read.
    [
      'no scan time',
      withoutAnnotation(recApp, 'kubescape.io/timestamp'),
      { kind: 'unreadable', record: { namespace: 'shop', name: 'deployment-recommender-app' }, subject: RECOMMENDER, container: 'app', reason: 'it has no kubescape.io/timestamp annotation in seconds' },
    ],
    // A number Date cannot hold, as microseconds would be: the record is unreadable, and no poll throws.
    [
      'a scan time outside the dates a Date holds',
      withAnnotation(recApp, 'kubescape.io/timestamp', '1795874002000000'),
      { kind: 'unreadable', record: { namespace: 'shop', name: 'deployment-recommender-app' }, subject: RECOMMENDER, container: 'app', reason: 'it has no kubescape.io/timestamp annotation in seconds' },
    ],
  ])('vulnerability summary %#: %s', (_n, item, expected) => expect(readVulnSummary(item)).toStrictEqual(expected));

  it.each<[string, unknown, Partial<VulnSummary>]>([
    // negligible 3 and unknown 1 count as other.
    [
      "an Istio container's counts, other included",
      recInit,
      {
        container: 'istio-init',
        image: 'docker.io/istio/proxyv2:1.32.0',
        counts: { critical: 0, high: 8, medium: 197, low: 10, other: 4 },
        manifest: { namespace: 'kubescape', name: 'docker.io-istio-proxyv2-1.32.0-a688d0' },
      },
    ],
    // Its reference is empty too, but its status is not ready, so it is a result, not an emptied body.
    ['an unsupported-schema result keeps its status and has no manifest', noRef, { status: 'unsupported-schema', image: null, manifest: null, container: 'local-path-provisioner' }],
  ])('vulnerability summary fields %#: %s', (_n, item, expected) => expect(pick(readVulnSummary(item), Object.keys(expected))).toStrictEqual(expected));

  // Kubescape counts the loaded vulnerabilities only when it learned the container and named their list, and it
  // leaves a count of 0 out of the record: a list named means an absent count is 0, no list named means not known.
  it.each<[string, unknown, readonly string[], unknown]>([
    [
      'a summary that names its loaded list and gives no loaded count has 0 loaded',
      withLoaded(recApp, {}, LOADED_LIST),
      ['loaded'],
      { loaded: { kind: 'counts', counts: { critical: 0, high: 0, medium: 0, low: 0, other: 0 }, manifest: LOADED_LIST } },
    ],
    ['the recorded summary, whose loaded reference is empty, has no loaded counts', recApp, ['loaded'], { loaded: { kind: 'not-known' } }],
    [
      'loaded counts by grade, negligible and unknown as other',
      withLoaded(recApp, { high: 8, medium: 2, negligible: 1 }, LOADED_LIST),
      ['loaded'],
      { loaded: { kind: 'counts', counts: { critical: 0, high: 8, medium: 2, low: 0, other: 1 }, manifest: LOADED_LIST } },
    ],
    ['a loaded count without a loaded reference is not used', withLoaded(recApp, { high: 8 }, { namespace: '', name: '' }), ['loaded'], { loaded: { kind: 'not-known' } }],
    [
      'a loaded reference with no namespace has counts and no list to ask for',
      withLoaded(recApp, { high: 1 }, { namespace: '', name: 'x' }),
      ['loaded'],
      { loaded: { kind: 'counts', counts: { critical: 0, high: 1, medium: 0, low: 0, other: 0 }, manifest: null } },
    ],
    // Only the loaded side is lost: the counts of every package still read.
    [
      'a loaded count that is not a number cannot be read, and the other counts stay',
      withLoaded(recApp, { high: 'eight' }, LOADED_LIST),
      ['counts', 'loaded'],
      { counts: { critical: 0, high: 9, medium: 3, low: 0, other: 0 }, loaded: { kind: 'cannot-read', reason: 'its count of loaded high vulnerabilities is not a number' } },
    ],
  ])('loaded counts %#: %s', (_n, item, keys, expected) => expect(pick(readVulnSummary(item), keys)).toStrictEqual(expected));
});

describe('readConfigSummary', () => {
  it.each<[string, unknown, Partial<ConfigSummary> | RecordRead<ConfigSummary>]>([
    [
      'a workload',
      wcssRec,
      {
        subject: { namespace: 'shop', kind: 'deployment', name: 'recommender' },
        kindAsWritten: 'Deployment',
        rbac: null,
        scannedAt: '2026-11-28T13:57:06.282Z',
        failed: { critical: 0, high: 9, medium: 10, low: 6, other: 0 },
        revision: '47682b1a-e5cf-44f6-a4bd-95022a4158f2/4',
      },
    ],
    // A record Kubescape deletes and writes again starts its resourceVersion again, so its uid tells the two apart;
    // without a uid, its creation time does.
    [
      'a record without a uid is versioned by its creation time',
      { ...wcssRec, metadata: { ...wcssRec.metadata, uid: undefined } },
      { revision: '2026-11-28T13:49:32Z/4' },
    ],
    [
      'an RBAC record',
      wcssRbac,
      {
        record: { namespace: 'kubescape', name: 'serviceaccount-istiod-role-istiod-rolebinding-istiod' },
        subject: { namespace: 'istio-system', kind: 'serviceaccount', name: 'istiod' },
        kindAsWritten: 'ServiceAccount',
        rbac: { role: 'istio-system/istiod', binding: 'istio-system/istiod' },
        scannedAt: '2026-11-28T13:49:32.561Z',
        failed: { critical: 0, high: 1, medium: 3, low: 0, other: 0 },
      },
    ],
    // Kubescape writes no namespace label on a result about a cluster-wide thing, such as a Namespace (an item of a fullSpec list page, whole).
    [
      'a cluster-wide thing',
      wcssNamespace,
      {
        record: { namespace: 'kubescape', name: 'namespace-default' },
        subject: { namespace: null, kind: 'namespace', name: 'default' },
        kindAsWritten: 'Namespace',
        rbac: null,
        scannedAt: '2026-11-28T13:49:32.561Z',
        failed: { critical: 0, high: 2, medium: 14, low: 1, other: 0 },
      },
    ],
    ['postgres', wcssPg, { scannedAt: '2026-11-28T14:53:54.958Z', failed: { critical: 0, high: 8, medium: 8, low: 6, other: 0 } }],
    // The same controls written last to first still list by id.
    [
      'the failed controls of an RBAC record, by id',
      withControls(wcssRbac, (controls) => controls.toReversed()),
      {
        controls: [
          { id: 'C-0007', severity: 'medium' },
          { id: 'C-0015', severity: 'high' },
          { id: 'C-0053', severity: 'medium' },
          { id: 'C-0186', severity: 'medium' },
        ],
      },
    ],
    // A plain LIST answers spec.controls as null; the labels still name the workload.
    [
      'from a plain list',
      wcssRecListItem,
      { kind: 'emptied', record: { namespace: 'shop', name: 'deployment-recommender' }, subject: { namespace: 'shop', kind: 'deployment', name: 'recommender' }, container: null },
    ],
    [
      'an RBAC record without its role name',
      withoutLabel(wcssRbac, 'kubescape.io/role-name'),
      { kind: 'unreadable', record: { namespace: 'kubescape', name: 'serviceaccount-istiod-role-istiod-rolebinding-istiod' }, subject: ISTIOD_ACCOUNT, container: null, reason: 'it has no kubescape.io/role-name label' },
    ],
    [
      'a control without its status',
      withControls(wcssRbac, (controls) => controls.map(([key, c]) => [key, key === 'C-0015' ? without(c, 'status') : c])),
      { kind: 'unreadable', record: { namespace: 'kubescape', name: 'serviceaccount-istiod-role-istiod-rolebinding-istiod' }, subject: ISTIOD_ACCOUNT, container: null, reason: 'its control C-0015 has no controlID, severity or status' },
    ],
  ])('configuration summary %#: %s', (_n, item, expected) => expect(pick(readConfigSummary(item), Object.keys(expected))).toStrictEqual(expected));
});

describe('findingsData', () => {
  it('reads a full page of a fullSpec list', () => {
    const d = findingsData(page1.items, []);
    expect([d.vulnerabilities.length, d.emptied.length, d.unreadable.length]).toStrictEqual([10, 0, 0]);
  });

  // findingsChanged compares two reads as JSON, so the same records in another order must read the same.
  // The emptied and unreadable records hold a pair with the same record on both sides, so the side decides.
  it('sorts each list by record namespace, then name, then side', () => {
    const d = findingsData(
      [
        recInit,
        noRef,
        recApp,
        recAppListItem,
        renamed(recAppListItem, 'deployment-recommender'),
        withoutLabel(recApp, 'kubescape.io/workload-name'),
        withoutLabel(renamed(recApp, 'deployment-recommender'), 'kubescape.io/workload-name'),
      ],
      [
        wcssRec,
        wcssPg,
        wcssRbac,
        wcssRecListItem,
        { ...wcssPg, spec: { ...wcssPg.spec, controls: null } },
        withoutLabel(wcssRec, 'kubescape.io/workload-name'),
        withoutLabel(wcssRbac, 'kubescape.io/role-name'),
      ],
    );
    const order = (list: readonly { side: string; record: { namespace: string; name: string } | null }[]) => list.map(({ side, record }) => ({ side, record }));
    expect([d.vulnerabilities.map((v) => v.record), d.configurations.map((c) => c.record), order(d.emptied), order(d.unreadable)]).toStrictEqual([
      [
        { namespace: 'local-path-storage', name: 'deployment-local-path-provisioner-local-path-provisioner' },
        { namespace: 'shop', name: 'deployment-recommender-app' },
        { namespace: 'shop', name: 'deployment-recommender-istio-init' },
      ],
      [
        { namespace: 'kubescape', name: 'serviceaccount-istiod-role-istiod-rolebinding-istiod' },
        { namespace: 'payments', name: 'deployment-postgres' },
        { namespace: 'shop', name: 'deployment-recommender' },
      ],
      [
        { side: 'configuration', record: { namespace: 'payments', name: 'deployment-postgres' } },
        { side: 'configuration', record: { namespace: 'shop', name: 'deployment-recommender' } },
        { side: 'vulnerabilities', record: { namespace: 'shop', name: 'deployment-recommender' } },
        { side: 'vulnerabilities', record: { namespace: 'shop', name: 'deployment-recommender-app' } },
      ],
      [
        { side: 'configuration', record: { namespace: 'kubescape', name: 'serviceaccount-istiod-role-istiod-rolebinding-istiod' } },
        { side: 'configuration', record: { namespace: 'shop', name: 'deployment-recommender' } },
        { side: 'vulnerabilities', record: { namespace: 'shop', name: 'deployment-recommender' } },
        { side: 'vulnerabilities', record: { namespace: 'shop', name: 'deployment-recommender-app' } },
      ],
    ]);
  });
});
