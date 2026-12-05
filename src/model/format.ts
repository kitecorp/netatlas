import type { ClusterResources, PolicyRef, WatchedKind } from './types';

const UNITS = [
  { ms: 86_400_000, short: 'd', long: 'day' },
  { ms: 3_600_000, short: 'h', long: 'hour' },
  { ms: 60_000, short: 'min', long: 'minute' },
  { ms: 1000, short: 's', long: 'second' },
] as const;

/** The overview's `12 min ago` (short) and the unreachable row's `12 minutes ago` (long), in the largest whole unit. */
export function formatAge(ms: number, style: 'short' | 'long'): string {
  const unit = UNITS.find((u) => ms >= u.ms) ?? UNITS[3];
  const n = Math.floor(Math.max(ms, 0) / unit.ms);
  return style === 'short' ? `${n} ${unit.short} ago` : `${n} ${unit.long}${n === 1 ? '' : 's'} ago`;
}

/** `a`, `a and b`, `a, b and c`; with `or`, `a, b or c`, for a sentence that says none of them is there. */
export function joinNames(names: readonly string[], last: 'and' | 'or' = 'and'): string {
  return joinedParts(names, (words) => words, last).join('');
}

/** The names with the words joinNames puts between them as parts of their own, so a page can make each name a link. */
export function joinedParts<T>(names: readonly T[], words: (text: string) => T, last: 'and' | 'or' = 'and'): T[] {
  return names.flatMap((n, i) => (i === 0 ? [n] : [words(i === names.length - 1 ? ` ${last} ` : ', '), n]));
}

/** The text with its first letter capitalised, so that the rest of a sentence stands on its own. */
export const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** A workload as a person reads it beside workloads of other namespaces: `traffic / client`. */
export const workloadText = (namespace: string, name: string): string => `${namespace} / ${name}`;

const NUMBER = new Intl.NumberFormat('en-US');

/** A number as the pages write it: `1,000`. */
export const numberText = (n: number): string => NUMBER.format(n);

/**
 * The first `most` names joined by commas, then how many more there are; `most` or fewer as `whole` joins them. A
 * list a cluster's objects make can be any length, so a sentence or a line holds only its first names.
 */
export const firstNames = (names: readonly string[], most: number, whole: (names: readonly string[]) => string = (all) => all.join(', ')): string =>
  names.length <= most ? whole(names) : `${names.slice(0, most).join(', ')} and ${numberText(names.length - most)} more`;

/** `1 pod`, `2 pods`. */
export const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const KIND_NAMES: Readonly<Record<WatchedKind, string>> = {
  namespaces: 'Namespaces',
  pods: 'Pods',
  replicasets: 'ReplicaSets',
  jobs: 'Jobs',
  daemonsets: 'DaemonSets',
  networkpolicies: 'NetworkPolicies',
  authorizationpolicies: 'AuthorizationPolicies',
  serviceentries: 'ServiceEntries',
  sidecars: 'Sidecars',
  services: 'Services',
  gateways: 'Gateways',
  gatewayclasses: 'GatewayClasses',
  endpointslices: 'EndpointSlices',
  ciliumnetworkpolicies: 'CiliumNetworkPolicies',
  ciliumclusterwidenetworkpolicies: 'CiliumClusterwideNetworkPolicies',
  ingresses: 'Ingresses',
  ingressclasses: 'IngressClasses',
  httproutes: 'HTTPRoutes',
  grpcroutes: 'GRPCRoutes',
  tlsroutes: 'TLSRoutes',
  tcproutes: 'TCPRoutes',
  udproutes: 'UDPRoutes',
  // Named apart from the Gateway API's Gateways, which a line may name beside them.
  istiogateways: "Istio's Gateways",
  virtualservices: 'VirtualServices',
  roles: 'Roles',
  clusterroles: 'ClusterRoles',
  rolebindings: 'RoleBindings',
  clusterrolebindings: 'ClusterRoleBindings',
};

/** `NetworkPolicies`, `AuthorizationPolicies`: a kind as people read it. */
export const kindName = (kind: WatchedKind): string => KIND_NAMES[kind];

/** The line shown for a kind the API server refused to list (403), which is never the same as having none. */
export const cannotReadLine = (kind: WatchedKind): string => `Cannot read ${KIND_NAMES[kind]}: netatlas's role does not allow it.`;

/** `netatlas's role may not read Gateways`: why a statement that rests on these kinds cannot be made. */
export const mayNotReadText = (kinds: readonly WatchedKind[]): string => `netatlas's role may not read ${joinNames(kinds.map(kindName))}`;

/**
 * A verdict's words when a kind the API server refused to list could decide it: the reader gives such a
 * kind as an empty list, which must never read as having none.
 */
export const cannotReadDepends = (kinds: readonly WatchedKind[]): string => `depends: ${mayNotReadText(kinds)}`;

/** Whether the API server refused to let netatlas list this kind. */
export const forbidden = (r: ClusterResources, kind: WatchedKind): boolean => r.readErrors.some((e) => e.kind === kind);

/**
 * The policy kinds a cluster has, read or not, in the order of the kinds of line: Cilium's two only where the cluster
 * serves them, AuthorizationPolicies only where Istio is installed.
 */
export const installedPolicyKinds = (r: ClusterResources): WatchedKind[] => [
  'networkpolicies',
  ...(r.ciliumPolicies === 'not-installed' ? [] : (['ciliumnetworkpolicies', 'ciliumclusterwidenetworkpolicies'] as const)),
  ...(r.authorizationPolicies === 'not-installed' ? [] : ['authorizationpolicies' as const]),
];

/**
 * The network's policy kinds netatlas may not read, in the order of the kinds of line: NetworkPolicies, then Cilium's
 * two where the cluster serves them. A policy of any of them could allow or refuse any call, so no network verdict
 * holds while one is unread.
 */
export const unreadNetworkPolicyKinds = (r: ClusterResources): WatchedKind[] => installedPolicyKinds(r).filter((k) => k !== 'authorizationpolicies' && forbidden(r, k));

/** What a page of a cluster says before netatlas has read it once. */
export const notReadYet = (cluster: string): string => `netatlas has not read ${cluster} yet.`;

/** What every list and side panel calls each policy kind. */
export const POLICY_KIND_TEXT: Readonly<Record<PolicyRef['kind'], string>> = {
  NetworkPolicy: 'NetworkPolicy',
  AuthorizationPolicy: 'Istio AuthorizationPolicy',
  CiliumNetworkPolicy: 'CiliumNetworkPolicy',
  CiliumClusterwideNetworkPolicy: 'CiliumClusterwideNetworkPolicy',
};

/** What Apply says, in the editor and in the route's answer, for a cluster netatlas cannot reach now. */
export const CANNOT_APPLY = 'netatlas cannot reach this cluster now, so it cannot apply. Copy YAML still works.';

/** What Create policy says, in the editor and in the create route's answer, for a cluster netatlas cannot reach now. */
export const CANNOT_CREATE = 'netatlas cannot reach this cluster now, so it cannot create the policy. Copy YAML still works.';

// Kubernetes' two name rules (apimachinery IsDNS1123Subdomain and IsDNS1123Label), in one place for the
// registry, the editor and the create route.
const DNS_SUBDOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const LONGEST_SUBDOMAIN = 253;

/** A lowercase DNS subdomain of at most 253 characters: the name of a NetworkPolicy, as of most objects. */
export const isKubernetesName = (name: string): boolean => name.length <= LONGEST_SUBDOMAIN && DNS_SUBDOMAIN.test(name);

/** What netatlas says of a name that is not a Kubernetes name, built from the same limit as the check. */
export const KUBERNETES_NAME_RULE = `Use lower case letters, digits, '-' and '.', starting and ending with a letter or digit, at most ${LONGEST_SUBDOMAIN} characters.`;

/** A DNS label, at most 63 characters and no dot: the name of a namespace, and of a cluster in the registry. */
export const isNamespaceName = (name: string): boolean => DNS_LABEL.test(name);

/**
 * `n` with one decimal below `wholeFrom` and whole from it. It stays a number, so printing it drops a
 * trailing `.0` (`9.0` prints `9`), and `count` can pick the singular for exactly 1.
 */
const figure = (n: number, wholeFrom: number): number => (n < wholeFrom ? Math.round(n * 10) / 10 : Math.round(n));

/** Below this a request rate reads `< 0.1`: one decimal cannot show it. */
const FEWEST_REQUESTS = 0.1;

/** A rate of things a second as a label shows it, by the thing's short name: `52 req/s`, `0.8 req/s`, `< 0.1 req/s`. */
const rateLabel = (perSecond: number, short: string): string => (perSecond < FEWEST_REQUESTS ? `< ${FEWEST_REQUESTS} ${short}/s` : `${figure(perSecond, 1)} ${short}/s`);

/** A rate of things a second in words: `52 requests a second`, `1 request a second`. */
const rateWords = (perSecond: number, one: string, many: string): string =>
  perSecond < FEWEST_REQUESTS ? `less than ${FEWEST_REQUESTS} ${many} a second` : `${count(figure(perSecond, 1), one, many)} a second`;

/** A traffic edge's request rate as its label shows it: `52 req/s`, `0.8 req/s`, `< 0.1 req/s`. */
export const formatRequests = (perSecond: number): string => rateLabel(perSecond, 'req');

/** The request rate in words: `52 requests a second`, `1 request a second`. */
export const requestWords = (perSecond: number): string => rateWords(perSecond, 'request', 'requests');

/** A rate of closed connections as an edge's label shows it: `0.2 conn/s`. */
export const formatConnections = (perSecond: number): string => rateLabel(perSecond, 'conn');

/** The rate of closed connections in words: `0.2 connections a second`, `1 connection a second`. */
export const connectionWords = (perSecond: number): string => rateWords(perSecond, 'connection', 'connections');

/** Below this a share, in percent, reads `< 0.1%`. */
const SMALLEST_PERCENT = 0.1;

const percent = (share: number) => figure(share * 100, 10);

/** The share of requests that failed, from 0 to 1, as a label shows it: `2.1%`, `15%`, `< 0.1%`. */
export function formatShare(share: number): string {
  return share * 100 < SMALLEST_PERCENT ? `< ${SMALLEST_PERCENT}%` : `${percent(share)}%`;
}

/** The share in words: `2.1 percent errors`. */
export function shareWords(share: number): string {
  return `${share * 100 < SMALLEST_PERCENT ? `less than ${SMALLEST_PERCENT}` : percent(share)} percent errors`;
}

/** The byte units by powers of 1000, largest first; the first one the rate reaches is used. */
const BYTE_UNITS = [
  { size: 1e6, short: 'MB', one: 'megabyte', many: 'megabytes' },
  { size: 1e3, short: 'kB', one: 'kilobyte', many: 'kilobytes' },
  { size: 1, short: 'B', one: 'byte', many: 'bytes' },
] as const;

type ByteUnit = (typeof BYTE_UNITS)[number];

/** The rate in its unit, or undefined below 1 byte a second, which reads `< 1 B/s`. */
function inUnit(perSecond: number): { n: number; unit: ByteUnit } | undefined {
  const i = BYTE_UNITS.findIndex((u) => perSecond >= u.size);
  const reached = BYTE_UNITS[i], larger = BYTE_UNITS[i - 1];
  if (!reached) return undefined;
  const at = (unit: ByteUnit) => ({ n: figure(perSecond / unit.size, 10), unit });
  // Rounding can carry the figure to 1000 (999.6 B/s), which is 1 of the next unit up.
  const v = at(reached);
  return v.n >= 1000 && larger ? at(larger) : v;
}

/** A byte rate as a label shows it, in B, kB or MB by powers of 1000: `18 kB/s`, `9.5 kB/s`, `< 1 B/s`. */
export function formatBytes(perSecond: number): string {
  const v = inUnit(perSecond);
  return v ? `${v.n} ${v.unit.short}/s` : '< 1 B/s';
}

/** The byte rate in words: `18 kilobytes a second over TCP`. */
export function bytesWords(perSecond: number): string {
  const v = inUnit(perSecond);
  return `${v ? count(v.n, v.unit.one, v.unit.many) : 'less than 1 byte'} a second over TCP`;
}
