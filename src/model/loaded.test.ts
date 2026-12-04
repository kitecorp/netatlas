import { describe, expect, it } from 'vitest';
import { DATA } from './fixtures/findings';
import { SHOP } from './fixtures/shop';
import { clusterFindings, type ContainerFindings, type FindingsRow } from './findings';
import type { Counts, Loaded } from './kubescape';
import { containerLoaded, containerLoadedText, loadedCell, loadedFigure, loadedNotes, loadedSides, LOADED_LEGEND, NO_LOADED_LIST, workloadLoaded, type LoadedSide } from './loaded';

const REC = 'shop/Deployment/recommender';

/** recommender's row as the findings read it from Kubescape's recorded results: its app container counted, and Istio's two. */
const REC_ROW: FindingsRow = (() => {
  const row = clusterFindings(SHOP, DATA).rows.find((r) => r.id === REC);
  if (!row) throw new Error('the findings hold no row for recommender');
  return row;
})();

const APP = ((c) => {
  if (!c) throw new Error("recommender's row has no app container");
  return c;
})(REC_ROW.containers[0]);

const counts = (critical: number, high: number, medium: number, low: number, other: number): Counts => ({ critical, high, medium, low, other });

/** The list of the packages recommender's app loaded, kept in Kubescape's namespace under the container's own name. */
const LOADED_LIST = { namespace: 'kubescape', name: 'replicaset-recommender-587c8cb65-app-c9f7-1aac' };
const loadedCounts = (c: Counts): Loaded => ({ kind: 'counts', counts: c, manifest: LOADED_LIST });
const NOT_KNOWN: Loaded = { kind: 'not-known' };
const NOT_SCANNED = { kind: 'not-scanned' } as const;

/** recommender's app container under another name, with its loaded side, and its own result as the findings read it unless given. */
const container = (name: string, loaded: Loaded | null, state: ContainerFindings['state'] = APP.state): ContainerFindings => ({ ...APP, container: name, state, loaded });

/** recommender's row with these own containers, Istio's two kept, and its vulnerabilities as read unless given. */
const row = (containers: readonly ContainerFindings[], vulnerabilities: FindingsRow['vulnerabilities'] = REC_ROW.vulnerabilities): FindingsRow => ({ ...REC_ROW, containers, vulnerabilities });

const C_0_8_2 = counts(0, 8, 2, 0, 0);

describe('containerLoaded', () => {
  it.each<[string, ContainerFindings, boolean, LoadedSide]>([
    ['a container with loaded counts', container('app', loadedCounts(C_0_8_2)), false, { kind: 'counts', counts: C_0_8_2, unscanned: [], soFar: false }],
    // kubevuln scans a profile that is still learning as well as a completed one (adapters/v1/container_profile.go:47-50
    // at v0.3.578, where `ready` is the learning status), and Kubescape's operator asks for a scan each time such a
    // profile is added or changes (utils/containerprofile.go:18-43 at v0.2.209). So a container Kubescape still learns
    // may already have loaded counts, which can still grow, and one without them may still get them.
    ['a container still learning, with the loaded counts so far', container('app', loadedCounts(C_0_8_2)), true, { kind: 'counts', counts: C_0_8_2, unscanned: [], soFar: true }],
    ['a container still learning from its start', container('app', NOT_KNOWN), true, { kind: 'learning' }],
    // Started late, or past learning without counts: waiting would not bring them, so it is not "not known yet".
    ['a container without loaded counts that is not learning', container('app', NOT_KNOWN), false, { kind: 'not-known' }],
    ['a container not scanned', container('app', null, NOT_SCANNED), false, { kind: 'not-scanned' }],
    ['a container whose result cannot be read', container('app', null, { kind: 'cannot-read' }), false, { kind: 'cannot-read' }],
    ['a container whose loaded count cannot be read', container('app', { kind: 'cannot-read', reason: 'its count of loaded high vulnerabilities is not a number' }), false, { kind: 'cannot-read' }],
  ])('%s', (_name, c, learning, expected) => expect(containerLoaded(c, learning)).toStrictEqual(expected));
});

describe('workloadLoaded', () => {
  it.each<[string, FindingsRow, readonly string[], LoadedSide]>([
    // A sum of the counted container alone would read as the workload's whole.
    ['a workload with one container counted and one learning reads learning', row([container('app', loadedCounts(C_0_8_2)), container('worker', NOT_KNOWN)]), ['worker'], { kind: 'learning' }],
    // "not known yet" would promise counts that the container not learning may never get.
    [
      'a workload with one container not known reads not known, even beside one learning',
      row([container('app', loadedCounts(C_0_8_2)), container('worker', NOT_KNOWN), container('cron', NOT_KNOWN)]),
      ['cron'],
      { kind: 'not-known' },
    ],
    // Istio's containers, whose loaded counts are not known, are not the workload's own and change nothing.
    [
      "a workload's loaded counts add up its containers'",
      row([container('app', loadedCounts(counts(0, 1, 2, 0, 0))), container('worker', loadedCounts(counts(1, 1, 0, 0, 0)))]),
      [],
      { kind: 'counts', counts: counts(1, 2, 2, 0, 0), unscanned: [], soFar: false },
    ],
    // One container still learning makes the sum one that can still grow.
    [
      "a workload's loaded counts with one container still learning are counts so far",
      row([container('app', loadedCounts(counts(0, 1, 2, 0, 0))), container('worker', loadedCounts(counts(1, 1, 0, 0, 0)))]),
      ['worker'],
      { kind: 'counts', counts: counts(1, 2, 2, 0, 0), unscanned: [], soFar: true },
    ],
    // The containers the scan left out are named beside the loaded counts too, as beside the counts of every package.
    [
      "a workload's loaded counts name the containers its scan left out",
      row([container('app', loadedCounts(C_0_8_2)), container('worker', null, NOT_SCANNED)], {
        kind: 'counts',
        counts: counts(0, 9, 3, 0, 0),
        scannedAt: '2026-11-28T13:53:22.000Z',
        unscanned: ['worker'],
      }),
      [],
      { kind: 'counts', counts: C_0_8_2, unscanned: ['worker'], soFar: false },
    ],
    ['a workload not scanned', row([container('app', null, NOT_SCANNED)], NOT_SCANNED), [], { kind: 'not-scanned' }],
    [
      "a workload with a container's loaded count that cannot be read",
      row([container('app', loadedCounts(C_0_8_2)), container('worker', { kind: 'cannot-read', reason: 'its count of loaded high vulnerabilities is not a number' })]),
      [],
      { kind: 'cannot-read' },
    ],
  ])('%s', (_name, r, learning, expected) => expect(workloadLoaded(r, new Set(learning))).toStrictEqual(expected));

  // Every workload of the cluster has a side, by its id: Kubescape's recorded summaries name no loaded list.
  it('the loaded side of every workload, recommender learning its app', () =>
    expect(loadedSides(clusterFindings(SHOP, DATA), new Map([[REC, new Set(['app'])]]))).toStrictEqual(
      new Map<string, LoadedSide>([
        ['shop/Deployment/recommender', { kind: 'learning' }],
        ['shop/Deployment/cart', { kind: 'not-scanned' }],
        ['shop/Deployment/frontend', { kind: 'not-scanned' }],
        ['payments/Deployment/postgres', { kind: 'not-known' }],
        ['payments/Deployment/api', { kind: 'not-scanned' }],
        ['ingress/Deployment/gateway', { kind: 'not-scanned' }],
        ['kube-system/Deployment/coredns', { kind: 'not-scanned' }],
      ]),
    ));
});

const SIDES = {
  counts: { kind: 'counts', counts: C_0_8_2, unscanned: [], soFar: false },
  soFar: { kind: 'counts', counts: C_0_8_2, unscanned: [], soFar: true },
  noneSoFar: { kind: 'counts', counts: counts(0, 0, 0, 0, 0), unscanned: [], soFar: true },
  learning: { kind: 'learning' },
  notKnown: { kind: 'not-known' },
  notScanned: { kind: 'not-scanned' },
  cannotRead: { kind: 'cannot-read' },
} as const satisfies Record<string, LoadedSide>;

describe('the words of the loaded side', () => {
  // The table's cell holds the short word alone; the reason is said once under the table.
  it("a workload's cell reads the short word", () =>
    expect([SIDES.counts, SIDES.soFar, SIDES.learning, SIDES.notKnown, SIDES.notScanned, SIDES.cannotRead].map(loadedCell)).toStrictEqual([
      '0 · 8',
      '0 · 8 so far',
      'not known yet',
      'not known',
      'not scanned',
      'cannot read',
    ]));

  it("a container's line says why", () =>
    expect([SIDES.counts, SIDES.soFar, SIDES.learning, SIDES.notKnown, SIDES.notScanned].map(containerLoadedText)).toStrictEqual([
      '0 · 8',
      '0 · 8 so far: Kubescape is still learning this container',
      'not known yet: Kubescape is still learning this container',
      'not known: Kubescape gave no loaded counts for this container',
      'not scanned',
    ]));

  // The counts read as the Vulnerabilities figure beside it does: the total, then the grades above 0.
  it("the Findings tab's figure", () =>
    expect([SIDES.counts, SIDES.soFar, SIDES.noneSoFar, SIDES.learning, SIDES.notKnown, SIDES.cannotRead].map(loadedFigure)).toStrictEqual([
      { value: '10', note: '8 high, 2 medium' },
      { value: '10', note: '8 high, 2 medium; so far: Kubescape is still learning a container of this workload' },
      { value: '0', note: 'none; so far: Kubescape is still learning a container of this workload' },
      { value: 'not known yet', note: 'Kubescape is still learning a container of this workload' },
      { value: 'not known', note: 'Kubescape gave no loaded counts for a container of this workload' },
      { value: 'cannot read', note: null },
    ]));

  // Each note once, the ones for a container still learning first; none for states the rows do not hold.
  it('the notes under the table name only the states listed', () =>
    expect([
      loadedNotes([SIDES.counts, SIDES.notKnown, SIDES.learning, SIDES.notKnown]),
      loadedNotes([SIDES.counts, SIDES.notScanned]),
      loadedNotes([SIDES.notKnown]),
      loadedNotes([SIDES.notKnown, SIDES.soFar, SIDES.learning, SIDES.soFar]),
      loadedNotes([SIDES.soFar]),
    ]).toStrictEqual([
      ['not known yet: Kubescape is still learning a container of the workload.', 'not known: Kubescape gave no loaded counts for a container of the workload.'],
      [],
      ['not known: Kubescape gave no loaded counts for a container of the workload.'],
      [
        'not known yet: Kubescape is still learning a container of the workload.',
        'so far: Kubescape is still learning a container of the workload, so its loaded counts can still grow.',
        'not known: Kubescape gave no loaded counts for a container of the workload.',
      ],
      ['so far: Kubescape is still learning a container of the workload, so its loaded counts can still grow.'],
    ]));

  // In place of a list of loaded packages that netatlas does not have, a sentence that does not repeat the container's Loaded line.
  // Kubescape compares the paths it recorded with the paths of each package's files, so a program run under another
  // name of the same file is not counted: the legend speaks of paths, not of files.
  it('the legend says what loaded means', () =>
    expect(LOADED_LEGEND).toBe('Loaded: vulnerabilities in a package with a file at a path the container ran or opened while Kubescape learned it. A package not used then may still be used later.'));

  it('a counted container whose loaded packages are not known says it has no list of them', () => expect(NO_LOADED_LIST).toBe('netatlas has no list of loaded packages for this container.'));
});
