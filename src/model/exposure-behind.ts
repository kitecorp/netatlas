// What a Service leads to: the workloads of the pods it sends requests to. netatlas can name them, and say when
// Kubernetes leaves them out of its endpoints, but never whether a request gets an answer.
import { compareText, workloadIdOf } from './classes';
import type { Behind, BehindWorkload, HostBehind, ReachedAt } from './exposure-types';
import { forbidden, mayNotReadText, workloadText } from './format';
import type { ClusterResources, PodInfo, ServiceInfo, WatchedKind } from './types';
import { podsAtAddress, selects } from './waypoints';

/** The items without their repeats, in the order they first came. */
export const unique = <T>(items: readonly T[]): T[] => [...new Set(items)];

/** Each workload of these pods once, sorted by id: a pod of a workload stands for the workload, never for itself. */
export function podsBehind(pods: readonly PodInfo[]): readonly BehindWorkload[] {
  return [...new Set(pods.map(workloadIdOf))].sort(compareText).map((id) => ({ id, sure: true }));
}

/**
 * Each workload of these lists once, sorted by id. A workload some way reaches surely is sure, even where another way
 * to it is not: the way in leads there either way.
 */
export function mergeBehind(lists: readonly (readonly BehindWorkload[])[]): BehindWorkload[] {
  const sure = new Map<string, boolean>();
  for (const w of lists.flat()) sure.set(w.id, (sure.get(w.id) ?? false) || w.sure);
  return [...sure].sort(([a], [b]) => compareText(a, b)).map(([id, s]) => ({ id, sure: s }));
}

/** A host and path line, and the workloads one use of it reaches. */
export type Reached = readonly [line: string, workloads: readonly BehindWorkload[]];

/**
 * Where each line of a way is reached. A line is on some of the way's servers, listeners or TLS hosts only, and the
 * order of its ports is the way's, so each kind works it out from the line as a whole, not from one use of it.
 */
export type ReachedAtOf = (line: string) => ReachedAt;

/**
 * One entry per line of a way's hosts, in their order. Two uses can write the same line (two listeners or servers, two
 * matches written alike, two paths of an Ingress), and the line then leads to what each of them reaches.
 */
export function hostsBehindOf(hosts: readonly string[], reached: readonly Reached[], at: ReachedAtOf): HostBehind[] {
  const byLine = Map.groupBy(reached, ([line]) => line);
  return hosts.map((host) => entryOf(host, mergeBehind((byLine.get(host) ?? []).map(([, workloads]) => workloads)), at));
}

// Only the address and ports are taken: a way's reach can carry more of its cells, which belong to the way alone.
function entryOf(host: string, behind: readonly BehindWorkload[], at: ReachedAtOf): HostBehind {
  const { address, ports } = at(host);
  return { host, behind, address, ports };
}

/** What a route's match asks that netatlas does not work out, so it cannot tell which requests the match takes. */
export type MatchDoubt = 'regex' | 'caller' | 'delegate-scope';

const MATCH_DOUBT_WORDS: Readonly<Record<MatchDoubt, string>> = {
  regex: 'netatlas does not evaluate regular expressions.',
  caller: 'netatlas does not evaluate a match on the caller.',
  'delegate-scope': "netatlas does not check that a delegate's matches are within the root's.",
};

/**
 * The note on a backend that such a match sends to, `backend` written as the way's notes name it (`Service <ns> /
 * <name>`). Istio's and the Gateway API's routes both write it, so the same doubt reads the same on either.
 */
export const matchDoubtNote = (backend: string, doubt: MatchDoubt): string => `cannot tell which requests reach ${backend}: ${MATCH_DOUBT_WORDS[doubt]}`;

/** Every line leading to the same workloads: where netatlas did not work out which line leads where, or none leads anywhere. */
export const hostsLeadingTo = (hosts: readonly string[], behind: readonly BehindWorkload[], at: ReachedAtOf): HostBehind[] => hosts.map((host) => entryOf(host, behind, at));

const nothing = (note: string): Behind => ({ workloads: [], notes: [note], anyWorkload: false });

// A kind netatlas may not read could hold any workload, so it may lead to one netatlas cannot name.
const cannotTell = (kind: WatchedKind): Behind => ({ workloads: [], notes: [`cannot tell: ${mayNotReadText([kind])}`], anyWorkload: true });

const podKey = (namespace: string, name: string) => `${namespace}/${name}`;

const serviceText = (s: Pick<ServiceInfo, 'namespace' | 'name'>) => `Service ${workloadText(s.namespace, s.name)}`;

/** A DNS name compared as DNS compares it: in any letter case, with or without the final dot of a full name. */
const dnsName = (host: string) => host.toLowerCase().replace(/\.$/, '');

const SERVICE_NAME = /^([^.]+)\.([^.]+)\.svc(?:\.(.+))?$/;

/**
 * The Service an alias names where its host is written as the cluster's DNS names a Service of the cluster,
 * `<name>.<namespace>.svc`, with or without the cluster domain after it. A host under another domain is outside the
 * cluster as far as netatlas can tell.
 */
function serviceNamed(host: string, clusterDomain: string): { readonly namespace: string; readonly name: string } | undefined {
  const [, name, namespace, domain] = SERVICE_NAME.exec(dnsName(host)) ?? [];
  if (name === undefined || namespace === undefined) return undefined;
  return domain === undefined || domain === dnsName(clusterDomain) ? { namespace, name } : undefined;
}

/**
 * The pods of the Service's namespace that its non-empty selector selects, the pods its EndpointSlices name in any
 * namespace, and the pods that hold an address an endpoint gives without naming a pod.
 */
function podsOfService(r: ClusterResources, service: ServiceInfo): Behind {
  if (forbidden(r, 'pods')) return cannotTell('pods');
  const hasSelector = Object.keys(service.selector).length > 0;
  // A Service without a selector reaches only the endpoints its slices give, so unread slices hide them all.
  if (!hasSelector && forbidden(r, 'endpointslices')) return cannotTell('endpointslices');
  const slices = r.endpointSlices.filter((s) => s.namespace === service.namespace && s.service === service.name);
  const endpoints = slices.flatMap((s) => s.pods);
  const named = new Set(endpoints.map((e) => podKey(e.namespace, e.name)));
  const pods = r.pods.filter((p) => (p.namespace === service.namespace && selects(service, p.labels)) || named.has(podKey(p.namespace, p.name)));
  // A call to an endpoint's address reaches the pod that holds it whether or not the endpoint names the pod. Pods on
  // the host network share their node's address, and which of them takes the call depends on its port, so a workload
  // is sure only where every pod at the address is one of its own.
  const atAddresses = slices
    .flatMap((s) => s.addresses)
    .map((address) => podsAtAddress(r, address))
    .filter((held) => held.length > 0);
  const byAddress = atAddresses.map((held) => {
    const sure = new Set(held.map(workloadIdOf)).size === 1;
    return held.map((p) => ({ id: workloadIdOf(p), sure }));
  });
  const workloads = mergeBehind([podsBehind(pods), ...byAddress]);
  if (workloads.length === 0) return { workloads, notes: ['no running pod'], anyWorkload: false };
  const kept = new Set(pods.map((p) => podKey(p.namespace, p.name)));
  const ownEndpoints = endpoints.filter((e) => kept.has(podKey(e.namespace, e.name)));
  // Kubernetes leaves a pod that is not ready out of the Service's endpoints; whether requests fail is not known here.
  // An endpoint that names no pod keeps no readiness netatlas reads, so a pod reached through one may be ready.
  const noneReady = atAddresses.length === 0 && ownEndpoints.length > 0 && ownEndpoints.every((e) => !e.ready);
  return { workloads, notes: noneReady ? ['none of its pods is ready'] : [], anyWorkload: false };
}

/**
 * Where an ExternalName Service leads: a call to it goes to whatever its host resolves to. netatlas follows an alias of
 * a Service of this cluster one step, so a loop of aliases cannot run forever; where an alias of an alias, or any
 * other host, leads it does not know.
 */
function aliasBehind(r: ClusterResources, alias: ServiceInfo, clusterDomain: string): Behind {
  const host = alias.externalNameHost ?? 'another host';
  const unresolved: Behind = { workloads: [], notes: [`cannot tell: ${serviceText(alias)} is an alias of ${host} (type ExternalName), which netatlas does not resolve`], anyWorkload: true };
  const target = alias.externalNameHost === undefined ? undefined : serviceNamed(alias.externalNameHost, clusterDomain);
  if (!target) return unresolved;
  const service = r.services.find((s) => s.namespace === target.namespace && s.name === target.name);
  if (!service) return nothing(`no workload: ${serviceText(alias)} is an alias of ${serviceText(target)}, which does not exist`);
  return service.type === 'ExternalName' ? unresolved : podsOfService(r, service);
}

function behindOf(r: ClusterResources, namespace: string, name: string, clusterDomain: string): Behind {
  if (forbidden(r, 'services')) return cannotTell('services');
  const service = r.services.find((s) => s.namespace === namespace && s.name === name);
  if (!service) return nothing(`no workload: ${serviceText({ namespace, name })} does not exist`);
  return service.type === 'ExternalName' ? aliasBehind(r, service, clusterDomain) : podsOfService(r, service);
}

const known = new WeakMap<ClusterResources, Map<string, Behind>>();

/**
 * The workloads behind the Service `namespace/name`. The first note that applies is the only one. Every way in to one
 * Service asks the same question of the same resources, so each answer is worked out once per resources object, and
 * once per cluster domain, which decides where an alias leads.
 */
export function serviceBehind(r: ClusterResources, namespace: string, name: string, clusterDomain: string): Behind {
  let answers = known.get(r);
  if (!answers) {
    answers = new Map();
    known.set(r, answers);
  }
  const key = JSON.stringify([clusterDomain, namespace, name]);
  const cached = answers.get(key);
  if (cached) return cached;
  const behind = behindOf(r, namespace, name, clusterDomain);
  answers.set(key, behind);
  return behind;
}
