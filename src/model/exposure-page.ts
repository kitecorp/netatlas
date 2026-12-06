// The Exposure page: every way into one cluster from outside it, grouped by kind, with the workloads behind each; and a
// workload's Ways in tab. Whether an address can be reached from the Internet is not known here, and a list netatlas
// could not read in full never reads as none.
import { compareText } from './classes';
import { linesTo, waysInCount } from './exposure';
import { WAY_IN_KINDS, type BehindWorkload, type WayIn, type WayInKind, type WayInLine, type WaysIn } from './exposure-types';
import { workloadText } from './format';
import { firstValue } from './span';
import type { ClusterSnapshot } from './types';
import { workloadHref, workloadRowsById, type WorkloadRow } from './workloads-page';

export interface ExposureFilter {
  readonly namespaces: readonly string[] | null;
  readonly kinds: readonly WayInKind[] | null;
  /** Open only: a way in with an open workload behind it. */
  readonly open: boolean;
  readonly query: string;
}

const isWayInKind = (k: string): k is WayInKind => WAY_IN_KINDS.some((x) => x.kind === k);

const values = (v: string | string[] | undefined): string[] => (v === undefined ? [] : ([] as string[]).concat(v));

/** The page's filters from its URL: `ns` (repeated), `kind` (repeated; a kind the page does not know is dropped), `open=1`, `q`. */
export function exposureFilter(params: Readonly<Record<string, string | string[] | undefined>>): ExposureFilter {
  const ns = values(params.ns);
  const kinds = values(params.kind).filter(isWayInKind);
  return { namespaces: ns.length ? ns : null, kinds: kinds.length ? kinds : null, open: firstValue(params.open) === '1', query: firstValue(params.q)?.trim() ?? '' };
}

/** One workload behind a way in, with what the Workloads list marks of it: whether it is open, and its vulnerabilities. */
export interface BehindCell {
  readonly text: string;
  readonly href: string;
  readonly open: boolean;
  readonly vulnerabilities: string;
}

export interface ExposureRow {
  readonly way: WayIn;
  readonly behind: readonly BehindCell[];
}

export interface ExposureGroup {
  readonly kind: WayInKind;
  readonly label: string;
  readonly count: string;
  readonly rows: readonly ExposureRow[];
}

export interface ExposureView {
  readonly groups: readonly ExposureGroup[];
  /** What the table says when it lists no row; null when it lists one. */
  readonly empty: string | null;
  readonly notes: readonly string[];
  /** Whether a grant hint follows the notes: some kind was refused by the role. */
  readonly grant: boolean;
  /** The namespaces the Namespaces filter offers: those of the ways in, by name. */
  readonly namespaces: readonly string[];
  /**
   * Whether the count of rows a filter leaves may be short: a kind a way in rests on was not read. The filters take
   * rows out of the table, never what netatlas could not read, so it holds whatever they leave.
   */
  readonly more: boolean;
}

/** The lead line of one cluster's Exposure page. */
export const exposureLead = (cluster: string): string =>
  `The ways into ${cluster} from outside it, and the workloads behind each. Whether an address can be reached from the Internet depends on the network around the cluster, which netatlas does not see.`;

export const EXPOSURE_CHOOSE = 'Choose a cluster to see its ways in.';

/** The accessible name of the page's table. */
export const exposureTableLabel = (cluster: string): string => `Ways in of ${cluster}`;

const labelOf = (kind: WayInKind): string => WAY_IN_KINDS.find((k) => k.kind === kind)?.label ?? kind;

/** The summary of the Kind of way in filter, as the Namespaces filter writes its own. */
export const kindsSummary = (kinds: readonly WayInKind[] | null): string => `Kind of way in: ${kinds?.length ? kinds.map(labelOf).join(', ') : 'all'}`;

/** Above the grant hints: a role set up before this release lacks the rules for the kinds the ways in rest on. */
export const EXPOSURE_RULES_LINE =
  "netatlas 0.11.0 reads Ingresses, IngressClasses, HTTPRoutes, GRPCRoutes, TLSRoutes, TCPRoutes, UDPRoutes, Istio's Gateways and VirtualServices. A role set up by an earlier release does not grant them:";

export const GATEWAY_API_ABSENT = 'This cluster serves no Gateway API, so it has no routes.';

const NO_MATCH = 'No way in matches these filters.';

/** `shop / cart`, with `, maybe` where netatlas is not sure the way leads there, linked to that workload's Ways in tab. */
function behindCell(cluster: string, rows: ReadonlyMap<string, WorkloadRow>, b: BehindWorkload): BehindCell {
  // A workload id is `<namespace>/<kind>/<name>`, and none of the three holds a `/`.
  const [namespace = '', kind = '', name = ''] = b.id.split('/');
  const row = rows.get(b.id);
  // Every workload behind a way is the workload of one of the cluster's pods, so the list holds its row; without one
  // there is no mark to show.
  return {
    text: `${workloadText(namespace, name)}${b.sure ? '' : ', maybe'}`,
    href: workloadHref(cluster, { namespace, kind, name }, 'ways-in'),
    open: row?.open ?? false,
    vulnerabilities: row?.vulnerabilities ?? '',
  };
}

/** Search reads the way in, its address, its hosts and paths and the workloads behind it, in any case. */
function matches(row: ExposureRow, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  return [row.way.object, ...row.way.address, ...row.way.hosts, ...row.behind.map((b) => b.text)].some((t) => t.toLowerCase().includes(q));
}

function keeps(row: ExposureRow, f: ExposureFilter): boolean {
  return (
    (f.namespaces === null || f.namespaces.includes(row.way.namespace)) &&
    (f.kinds === null || f.kinds.includes(row.way.kind)) &&
    (!f.open || row.behind.some((b) => b.open)) &&
    matches(row, f.query)
  );
}

/** No way in at all: certain only when netatlas read every kind a way in rests on. */
const noWayText = (cluster: string, ways: WaysIn): string =>
  ways.unread.length
    ? `netatlas found no way into ${cluster} in what it could read.`
    : `Nothing in ${cluster} is opened to outside by a load balancer, a node port, an external IP, an Ingress, a Gateway route, an Istio route, a host port or host networking.`;

/** One cluster's ways in as the page shows them: by kind in the filter's order, each kind with a row as one group. */
export function exposureView(s: ClusterSnapshot, ways: WaysIn, filter: ExposureFilter): ExposureView {
  const workloads = workloadRowsById(s, ways);
  const rows = ways.ways.map((way): ExposureRow => ({ way, behind: way.behind.map((b) => behindCell(s.name, workloads, b)) })).filter((row) => keeps(row, filter));
  const groups = WAY_IN_KINDS.flatMap(({ kind, label }): ExposureGroup[] => {
    const own = rows.filter((row) => row.way.kind === kind);
    return own.length ? [{ kind, label, count: String(own.length), rows: own }] : [];
  });
  const empty = rows.length ? null : ways.ways.length ? NO_MATCH : noWayText(s.name, ways);
  return {
    groups,
    empty,
    notes: ways.gatewayApiAbsent ? [...ways.unread, GATEWAY_API_ABSENT] : ways.unread,
    grant: ways.grant,
    namespaces: [...new Set(ways.ways.map((w) => w.namespace))].sort(compareText),
    more: ways.unread.length > 0,
  };
}

export interface WaysInTab {
  /** One per host and path that leads to the workload, then one per way that leads to it by its address only. */
  readonly lines: readonly WayInLine[];
  readonly empty: string | null;
  readonly notes: readonly string[];
}

/** A workload's Ways in tab: the lines that lead to it, sure or not; none found is certain only when nothing is unsure. */
export function waysInTab(ways: WaysIn, workloadId: string, name: string): WaysInTab {
  const lines = linesTo(ways, workloadId);
  const certain = !waysInCount(ways, workloadId).maybe;
  const empty = lines.length
    ? null
    : certain
      ? `Nothing opens ${name} to outside the cluster: no load balancer, node port, external IP, Ingress, Gateway route, Istio route, host port or host networking leads to it.`
      : `netatlas found no way in to ${name} in what it could read.`;
  return { lines, empty, notes: ways.unread };
}

/** The lead above the tab's table: as on the Exposure page, whether an address can be reached is not known here. */
export const waysInTabLead = (name: string, cluster: string): string =>
  `The ways into ${name} from outside ${cluster}. Whether an address can be reached from the Internet depends on the network around the cluster, which netatlas does not see.`;

/** Where a line heads its row: the way leads to the workload through no host and path of its own. */
export const BY_ADDRESS_ONLY = 'by its address only';

/** The accessible name of the tab's table. */
export const waysInTabLabel = (name: string): string => `Ways in to ${name}`;

/**
 * Where a page's grant commands go when it shows both the ways' lines and Kubescape's. Both would show the same
 * commands, since one upgrade of the chart grants every rule, so they show once: under the rules line where the role
 * refused a kind the ways in rest on, and otherwise with Kubescape's lines, which show them only where Kubescape's
 * results or records were refused. A model reads nothing of the server, so the hints are whatever the page passes.
 */
export function grantHintsOnce<T>(grant: boolean, hints: readonly T[]): { readonly ways: readonly T[]; readonly kubescape: readonly T[] } {
  return grant ? { ways: hints, kubescape: [] } : { ways: [], kubescape: hints };
}
