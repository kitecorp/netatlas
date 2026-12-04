import { describe, expect, it } from 'vitest';
import { alikeColumns, alikeSets, alikeWords, besideRoute, type AlikeSet } from './alike';
import type { Flow, FlowNode } from './flow';
import type { Point } from './label-spots';
import { LARGE_CALLS, largeFlow, largeId } from './large-traffic.fixture';

/** The 35 jobs of the large cluster's `batch` namespace, by name in code unit order. */
const JOBS = [
  'ad-feed', 'audit-trail', 'cart-cleanup', 'catalog-export', 'catalog-import', 'churn-model', 'coupon-expiry', 'feed-export', 'fraud-score',
  'fx-rates', 'image-resize', 'invoice-run', 'label-print', 'ledger-close', 'log-archive', 'mail-digest', 'order-backup', 'payout-run',
  'price-sync', 'rank-model', 'refund-run', 'report-daily', 'report-weekly', 'retention-mail', 'review-scan', 'route-plan', 'search-index',
  'session-cleanup', 'sitemap', 'stock-sync', 'supplier-feed', 'survey-mail', 'tax-rates', 'user-backup', 'warehouse-sync',
];
const job = (name: string): string => largeId('batch', name);

// Boxes read at 11/12 of their size, inside a namespace frame's sides: 1525 px holds 7 boxes a row and one pixel more
// holds 8, and a map too narrow for one box still lays one a row.
it.each<[number, number]>([
  [1119, 5],
  [1525, 7],
  [1526, 8],
  [100, 1],
])('a map %i px wide lays alike workloads %i boxes a row', (mapWidth, expected) => {
  expect(alikeColumns(mapWidth)).toBe(expected);
});

describe('alike workloads of the large cluster', () => {
  it('gathers the 35 jobs that call the same three services into one set, by name', () => {
    expect(alikeSets(largeFlow(), LARGE_CALLS, 5)).toStrictEqual([{ id: 'rows:batch/Deployment/ad-feed', namespace: 'batch', members: JOBS.map(job) }]);
  });

  // A set folds only when one row cannot hold it.
  it('gathers none when one row holds all 35 jobs', () => {
    expect(alikeSets(largeFlow(), LARGE_CALLS, 35)).toStrictEqual([]);
  });

  it('leaves out a job that makes one call more than the others', () => {
    const calls = [...LARGE_CALLS, { source: job('fx-rates'), target: largeId('messaging', 'events') }];

    expect(alikeSets(largeFlow(), calls, 5)).toStrictEqual([{ id: 'rows:batch/Deployment/ad-feed', namespace: 'batch', members: JOBS.filter((n) => n !== 'fx-rates').map(job) }]);
  });
});

/** A namespace's frame and its workloads `<namespace>/Deployment/<name>`, as toFlow gives them. */
const namespaceWith = (ns: string, names: readonly string[]): FlowNode[] => [
  { id: `namespace:${ns}`, type: 'namespace', label: `namespace ${ns}`, sub: '', tone: 'normal' },
  ...names.map((name): FlowNode => ({ id: largeId(ns, name), type: 'workload', parent: `namespace:${ns}`, label: name, sub: '1 pod · open', tone: 'open', lines: 2 })),
];
const flowOf = (nodes: readonly FlowNode[]): Flow => ({ nodes, edges: [], counts: { workloads: nodes.filter((n) => n.type === 'workload').length, policies: 0, open: 0 } });

// Workloads that make no call and take none share their callers and callees: none.
it('gathers six workloads of one namespace with no call at all into one set, by name', () => {
  const f = flowOf(namespaceWith('nightly', ['sweep', 'archive', 'compact', 'export', 'rotate', 'backup']));

  expect(alikeSets(f, [], 5)).toStrictEqual([
    {
      id: 'rows:nightly/Deployment/archive',
      namespace: 'nightly',
      members: ['archive', 'backup', 'compact', 'export', 'rotate', 'sweep'].map((n) => largeId('nightly', n)),
    },
  ]);
});

// The Internet and the boxes for callers or services with no workload stand outside every namespace, so they never join.
it('never gathers boxes outside the namespaces, such as services no workload answered', () => {
  const outside = ['a', 'b', 'c', 'd', 'e', 'f'].map((n): FlowNode => ({ id: `service:${n}.nightly.svc.cluster.local`, type: 'outside', label: n, sub: 'no workload answered', tone: 'normal' }));

  expect(alikeSets(flowOf(outside), [], 5)).toStrictEqual([]);
});

// Joined, the two namespaces' eight workloads would make one call each, the same one, too many for a row of five; a
// block stands inside one namespace frame, so it never holds workloads of two.
it('never gathers workloads of two namespaces into one set, even with the same calls', () => {
  const f = flowOf([...namespaceWith('east', ['a', 'b', 'c', 'd']), ...namespaceWith('west', ['e', 'f', 'g', 'h']), ...namespaceWith('platform', ['config'])]);
  const calls = [...['a', 'b', 'c', 'd'].map((n) => largeId('east', n)), ...['e', 'f', 'g', 'h'].map((n) => largeId('west', n))].map((source) => ({ source, target: largeId('platform', 'config') }));

  expect(alikeSets(f, calls, 5)).toStrictEqual([]);
});

// Six workloads call the same database, each called by a caller of its own: a line from each caller goes to one box, so
// the six cannot be one line from a block.
it('never gathers workloads that make the same calls but take them from different callers', () => {
  const ends = ['1', '2', '3', '4', '5', '6'];
  const f = flowOf([...namespaceWith('edge', ends.map((n) => `caller-${n}`)), ...namespaceWith('api', ends.map((n) => `worker-${n}`)), ...namespaceWith('data', ['db'])]);
  const calls = ends.flatMap((n) => [
    { source: largeId('edge', `caller-${n}`), target: largeId('api', `worker-${n}`) },
    { source: largeId('api', `worker-${n}`), target: largeId('data', 'db') },
  ]);

  expect(alikeSets(f, calls, 5)).toStrictEqual([]);
});

// A member's box says what the block's outline shows: that it is one of several alike workloads, which the map draws as
// one line to each peer.
describe('what the box of a workload in a block adds to its spoken name', () => {
  const NIGHTLY: AlikeSet = { id: 'rows:nightly/Deployment/archive', namespace: 'nightly', members: ['archive', 'backup', 'compact', 'export', 'rotate', 'sweep'].map((n) => largeId('nightly', n)) };
  const BATCH: AlikeSet = { id: 'rows:batch/Deployment/ad-feed', namespace: 'batch', members: JOBS.map(job) };

  it.each<[string, string, string]>([
    ['a job of the 35', job('fx-rates'), ', one of 35 alike workloads of batch, drawn as one line'],
    ['a workload of the second set', largeId('nightly', 'sweep'), ', one of 6 alike workloads of nightly, drawn as one line'],
    // A box outside every block is drawn with its own lines, so it adds nothing.
    ['a workload in no set', largeId('platform', 'config'), ''],
  ])('%s', (_n, id, expected) => {
    expect(alikeWords(id, [BATCH, NIGHTLY])).toBe(expected);
  });
});

// The k-th line of a block to one peer runs 6 px beside the one before it and still ends on the same box edges: its
// first and last points move only across, its bends across and down.
it.each<[string, number, Point[]]>([
  ['the first line keeps the route', 0, [{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 50, y: 100 }, { x: 50, y: 200 }]],
  ['the second line runs 6 px beside it', 1, [{ x: 6, y: 0 }, { x: 6, y: 106 }, { x: 56, y: 106 }, { x: 56, y: 200 }]],
  ['the third line runs 12 px beside it', 2, [{ x: 12, y: 0 }, { x: 12, y: 112 }, { x: 62, y: 112 }, { x: 62, y: 200 }]],
])('a line beside a routed one %#: %s', (_name, k, expected) => {
  expect(besideRoute([{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 50, y: 100 }, { x: 50, y: 200 }], k)).toStrictEqual(expected);
});
