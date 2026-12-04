import { OUTSIDE } from './classes';
import { boxLines, type Flow, type FlowEdge, type FlowNode } from './flow';
import { count } from './format';

/**
 * An invented cluster as large as the one a Traffic map was unreadable on: six namespaces, 58 workloads and 144 calls.
 * `batch` holds 35 jobs that each call the same three services, `store` 15 workloads with many calls among them, and four
 * namespaces are small. The Internet calls `gateway/edge-proxy`. Every name is invented.
 */
export const LARGE_NAMESPACES: Readonly<Record<string, readonly string[]>> = {
  gateway: ['edge-proxy'],
  accounts: ['login', 'profile', 'session-cache'],
  store: ['web', 'mobile-bff', 'admin', 'partner-bff', 'search', 'checkout', 'catalog', 'cart', 'pricing', 'orders', 'stock', 'payments', 'delivery', 'reviews', 'suggest'],
  batch: [
    'ledger-close', 'invoice-run', 'mail-digest', 'feed-export', 'image-resize', 'price-sync', 'stock-sync', 'report-daily', 'report-weekly',
    'cart-cleanup', 'session-cleanup', 'tax-rates', 'fx-rates', 'sitemap', 'search-index', 'review-scan', 'fraud-score', 'refund-run',
    'payout-run', 'coupon-expiry', 'order-backup', 'user-backup', 'audit-trail', 'churn-model', 'rank-model', 'label-print', 'route-plan',
    'supplier-feed', 'catalog-import', 'catalog-export', 'warehouse-sync', 'ad-feed', 'survey-mail', 'retention-mail', 'log-archive',
  ],
  platform: ['config', 'telemetry'],
  messaging: ['queue', 'events'],
};

/** A workload's id as toFlow gives it. */
export const largeId = (namespace: string, name: string): string => `${namespace}/Deployment/${name}`;

const namespaceOf = new Map(Object.entries(LARGE_NAMESPACES).flatMap(([ns, names]) => names.map((n): [string, string] => [n, ns])));
const idOf = (name: string): string => (name === OUTSIDE ? OUTSIDE : largeId(namespaceOf.get(name) ?? '', name));

const CALLS_BY_NAME: readonly (readonly [string, string])[] = [
  [OUTSIDE, 'edge-proxy'],
  ...['web', 'mobile-bff', 'admin', 'partner-bff'].map((t) => ['edge-proxy', t] as const),
  ...['search', 'checkout', 'catalog', 'cart', 'reviews', 'suggest', 'login'].map((t) => ['web', t] as const),
  ...['catalog', 'cart', 'checkout', 'login', 'profile'].map((t) => ['mobile-bff', t] as const),
  ...['orders', 'stock', 'catalog', 'login'].map((t) => ['admin', t] as const),
  ...['catalog', 'stock', 'pricing'].map((t) => ['partner-bff', t] as const),
  ...['catalog', 'suggest'].map((t) => ['search', t] as const),
  ...['cart', 'pricing', 'payments', 'orders', 'delivery'].map((t) => ['checkout', t] as const),
  ...['stock', 'payments', 'events'].map((t) => ['orders', t] as const),
  ['payments', 'events'],
  ['delivery', 'events'],
  ['catalog', 'telemetry'],
  ...['session-cache', 'profile'].map((t) => ['login', t] as const),
  ...(LARGE_NAMESPACES.batch ?? []).flatMap((job) => ['config', 'telemetry', 'queue'].map((t) => [job, t] as const)),
];

/** The 144 calls of the cluster, as the Traffic page hands them to the layout: each pair once. */
export const LARGE_CALLS: readonly Pick<FlowEdge, 'source' | 'target'>[] = CALLS_BY_NAME.map(([from, to]) => ({ source: idOf(from), target: idOf(to) }));

// Pods are invented but steady, so every run lays out the same map.
const podsAt = (i: number): number => 1 + (i % 3);

/** The cluster's Traffic map before its calls are drawn: each namespace's frame before its workloads, then the Internet. */
export function largeFlow(): Flow {
  const nodes: FlowNode[] = [];
  let i = 0;
  for (const [ns, names] of Object.entries(LARGE_NAMESPACES)) {
    nodes.push({ id: `namespace:${ns}`, type: 'namespace', label: `namespace ${ns}`, sub: '', tone: 'normal' });
    for (const name of names) {
      const pods = count(podsAt(i++), 'pod', 'pods');
      // A box holds the lines of whichever view shows more, as toFlow counts them.
      const lines = Math.max(boxLines({ label: name, sub: `${pods} · no policy`, marks: [] }), boxLines({ label: name, sub: `${pods} · open`, marks: [] }));
      nodes.push({ id: largeId(ns, name), type: 'workload', parent: `namespace:${ns}`, label: name, sub: `${pods} · open`, tone: 'open', lines });
    }
  }
  nodes.push({ id: OUTSIDE, type: 'outside', label: 'Internet', sub: 'outside the cluster', tone: 'normal' });
  return { nodes, edges: [], counts: { workloads: nodes.filter((n) => n.type === 'workload').length, policies: 0, open: 0 } };
}

/** The calls as the Traffic map draws them with no comparison, each its own line with a steady invented rate. */
export const largeCallEdges = (): FlowEdge[] =>
  LARGE_CALLS.map((c, i): FlowEdge => ({ id: `traffic-${i}`, source: c.source, target: c.target, kind: 'traffic', label: `${(((i * 7) % 40) / 10 + 0.2).toFixed(1)} req/s`, ariaLabel: '' }));
