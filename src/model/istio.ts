import { compareText, podClasses, refOf, uniqueRefs, type PodClass } from './classes';
import { joinNames } from './format';
import { isIngressGateway, isWaypoint, type ProxySigns } from './istio-proxies';
import { matchesSelector } from './selectors';
import type { AuthorizationPolicyObject, ClusterResources, IstioOperation, IstioRule, IstioSource, PolicyRef } from './types';
import { ambientWaysIn, counts, targetOutcomes, targetsOf, untoldForEveryCaller, waypointAccounts, waypointText, type WayThrough } from './waypoints';

export interface IstioEdge {
  readonly from: string;
  readonly to: string;
  /** The requests the edge allows, such as 'GET /cart' or 'any request'. */
  readonly label: string;
  /** The ALLOW policies that let the call in; empty when no ALLOW policy selects the callee. */
  readonly via: readonly PolicyRef[];
  /** The CUSTOM and DENY policies that may refuse some of its requests; absent when there is none. A CUSTOM or DENY policy allows nothing. */
  readonly mayRefuse?: readonly PolicyRef[];
  readonly depends?: 'depends on the request';
  /** Set when the caller is outside the mesh: its plain-text call gets in only while the destination's mutual TLS mode is not STRICT. */
  readonly plainText?: 'accepted unless mutual TLS is STRICT';
  /**
   * Set on an edge from a caller that may reach the callee through a waypoint: which way in its calls take.
   * `straight to its pods`, judged by the callee's selector policies alone; `through waypoint shop / waypoint, to Service
   * recommender`, `..., to ServiceEntry legacy-vm` or `..., to its pods`, judged at the waypoint and then at the pods;
   * `through waypoint shop / waypoint` where every way through that waypoint gives the same answer. An ingress gateway's
   * way through a waypoint ends `, if istiod sends ingress calls through waypoints`.
   */
  readonly way?: typeof STRAIGHT | `through waypoint ${string}`;
}

export interface IstioResult {
  /** The policies that apply to each workload. */
  readonly applied: ReadonlyMap<string, readonly PolicyRef[]>;
  /** The policies of workloads outside the mesh, which have no proxy to enforce them. */
  readonly notEnforced: ReadonlyMap<string, readonly PolicyRef[]>;
  /**
   * The policies attached by targetRef or targetRefs that the views name apart: each with a target that is enforced
   * nowhere, not evaluated, or whose waypoint netatlas cannot tell (`targetOutcomes`).
   */
  readonly notEvaluated: readonly PolicyRef[];
  readonly edges: readonly IstioEdge[];
  /**
   * The pairs of workloads whose every call Istio refuses, whichever pods make and serve it and whichever way in it
   * takes, sorted by caller and callee. An edge's absence does not say this: a callee with only DENY policies (or, in
   * ambient, only CUSTOM ones) has no edge and lets in every caller no DENY rule matches. A pair whose caller may reach
   * the callee through a waypoint as well as straight to its pods is here only when every way refuses it. None is here
   * whose caller may take a way in that netatlas cannot judge (`ambientWaysIn`'s `untold`): to an address of the
   * callee's that an EndpointSlice lists without naming the pod, through a Service that reaches the callee only by an
   * EndpointSlice and whose waypoint netatlas cannot tell, or by any Service while netatlas may not read EndpointSlices.
   */
  readonly denied: readonly { readonly from: string; readonly to: string }[];
  /**
   * The pairs refused on the way straight to the callee's pods, by its selector policies alone, sorted as `denied`:
   * a measured call that names the callee went that way, since ztunnel names the waypoint as the destination of a call
   * through it.
   */
  readonly deniedStraight: readonly { readonly from: string; readonly to: string }[];
  /**
   * The pairs whose caller may reach the callee by several ways in that give different answers: refused one way and let
   * in another, or let in by other policies or for other requests; and those refused every way netatlas judges while a
   * way it cannot judge may let them in (`denied`). A record that does not say which address a call used, as
   * Kubescape's, cannot judge a call between them. Sorted as `denied`.
   */
  readonly waysDisagree: readonly { readonly from: string; readonly to: string }[];
  /**
   * Each workload whose own selector policies refuse the identity of a waypoint that takes calls to it, at every pod the
   * waypoint reaches, with those waypoints, sorted: every call through such a waypoint is refused at its pods, whoever
   * made it, since its pods see the waypoint's identity, not the caller's.
   */
  readonly refusesWaypoint: ReadonlyMap<string, readonly string[]>;
  /**
   * Each workload in the mesh that CUSTOM or DENY policies select and no ALLOW policy does, with those policies: Istio
   * lets in every request to it that they do not refuse. A workload with any pod an ALLOW policy selects is left out.
   */
  readonly withoutAllow: ReadonlyMap<string, readonly PolicyRef[]>;
  /** The workloads in the mesh that an ALLOW policy selects: a workload outside the mesh has no proxy to enforce one. */
  readonly allowSelected: ReadonlySet<string>;
  /**
   * Each workload in the mesh with any pod an ALLOW policy with an empty rule selects, with those ALLOW policies and the
   * CUSTOM and DENY policies that select any of its pods. ALLOW policies add up, so such a rule lets every request in
   * whatever the others say, and Istio lets in every request that the CUSTOM and DENY policies do not refuse.
   */
  readonly allowEvery: ReadonlyMap<string, { readonly allow: readonly PolicyRef[]; readonly refusers: readonly PolicyRef[] }>;
  /**
   * Each workload in the mesh whose every pod an enforced DENY policy with an empty rule selects, with those policies.
   * "An empty rule is always matched", and Istio denies a request any DENY policy matches before it reads an ALLOW
   * policy (https://istio.io/latest/docs/reference/config/security/authorization-policy/), so such a policy refuses
   * every request to it. A CUSTOM policy never counts: the service it hands each request to decides, and netatlas
   * cannot know its answer.
   */
  readonly denyEvery: ReadonlyMap<string, readonly PolicyRef[]>;
}

type Match = 'yes' | 'no' | 'depends';
/** The actions evaluated per caller; CUSTOM is matched as an ALLOW rule is, since its rules say which requests go to the external service. */
type Action = 'ALLOW' | 'DENY';
/** The caller's mutual TLS identity; every part is empty for a plain-text caller, which has none. */
interface Source {
  readonly principal: string;
  readonly namespace: string;
  /** `<namespace>/<account>`. */
  readonly serviceAccount: string;
  readonly trustDomain: string;
  /** Set for a waypoint that runs no pod netatlas sees: it has an identity, and netatlas does not know it. */
  readonly unknown?: true;
}

const PLAIN_SOURCE: Source = { principal: '', namespace: '', serviceAccount: '', trustDomain: '' };
const UNKNOWN_SOURCE: Source = { ...PLAIN_SOURCE, unknown: true };

const DEPENDS = 'depends on the request';
const PLAIN_TEXT = 'accepted unless mutual TLS is STRICT';
/** The note on an edge from a caller that may also pass a waypoint into the callee (IstioEdge `way`). */
export const STRAIGHT = 'straight to its pods';
/** The label of an edge whose rule names no method, path, host or port: it lets in every request of its callers. */
export const ANY_REQUEST = 'any request';

/**
 * Istio's string match: exact, a 'prefix*', a '*suffix', or '*', which is a presence match: "`*`
 * will match when value is not empty" (https://istio.io/latest/docs/reference/config/security/authorization-policy/).
 */
export function istioMatch(pattern: string, value: string): boolean {
  if (pattern === '*') return value !== '';
  if (pattern.startsWith('*')) return value.endsWith(pattern.slice(1));
  if (pattern.endsWith('*')) return value.startsWith(pattern.slice(0, -1));
  return pattern === value;
}

// Every part of one source or rule must hold, so the weakest part decides; any one of several sources
// or operations suffices, so the strongest decides.
const RANK: Readonly<Record<Match, number>> = { no: 0, depends: 1, yes: 2 };
const all = (ms: readonly Match[]): Match => ms.reduce<Match>((a, m) => (RANK[m] < RANK[a] ? m : a), 'yes');
const any = (ms: readonly Match[]): Match => ms.reduce<Match>((a, m) => (RANK[m] > RANK[a] ? m : a), 'no');

const listed = (values: readonly string[] | undefined): values is readonly string[] => !!values?.length;

/** A field Istio compares with the mutual TLS identity: `values` must match, `notValues` must not. */
const identity = (value: string, values: readonly string[] | undefined, notValues: readonly string[] | undefined): Match[] => [
  ...(listed(values) ? [values.some((p) => istioMatch(p, value)) ? 'yes' : 'no'] as const : []),
  ...(listed(notValues) ? [notValues.some((p) => istioMatch(p, value)) ? 'no' : 'yes'] as const : []),
];

// The fields of a rule, source and operation that the reference lists (https://istio.io/latest/docs/
// reference/config/security/authorization-policy/, read for release 1.32, the Istio the journeys install).
// A field outside these lists could narrow or widen the rule in ways netatlas cannot know, so it makes
// that part depend on the request: it never reads as "any source".
const RULE_FIELDS = new Set(['from', 'to', 'when']);
const FROM_FIELDS = new Set(['source']);
const TO_FIELDS = new Set(['operation']);
const SOURCE_FIELDS = new Set([
  'principals', 'notPrincipals', 'requestPrincipals', 'notRequestPrincipals', 'namespaces', 'notNamespaces',
  'serviceAccounts', 'notServiceAccounts', 'ipBlocks', 'notIpBlocks', 'remoteIpBlocks', 'notRemoteIpBlocks',
  'trustDomains', 'notTrustDomains',
]);
const OPERATION_FIELDS = new Set(['hosts', 'notHosts', 'ports', 'notPorts', 'methods', 'notMethods', 'paths', 'notPaths']);
const unknown = (o: object, known: ReadonlySet<string>): Match[] => (Object.keys(o).some((k) => !known.has(k)) ? ['depends'] : []);

/**
 * `serviceAccounts` is `<namespace>/<account>`, or `<account>` for one in the policy's namespace, and
 * allows "no form of wildcard", so it is compared exactly.
 */
function accounts(src: Source, policyNs: string, values: readonly string[] | undefined, notValues: readonly string[] | undefined): Match[] {
  const named = (vs: readonly string[]) => vs.some((v) => src.serviceAccount !== '' && (v.includes('/') ? v : `${policyNs}/${v}`) === src.serviceAccount);
  return [...(listed(values) ? [named(values) ? 'yes' : 'no'] as const : []), ...(listed(notValues) ? [named(notValues) ? 'no' : 'yes'] as const : [])];
}

function sourceMatch(s: IstioSource, src: Source, policyNs: string): Match {
  // JWT principals and addresses are known only from each request.
  const perRequest = [s.requestPrincipals, s.notRequestPrincipals, s.ipBlocks, s.notIpBlocks, s.remoteIpBlocks, s.notRemoteIpBlocks].some(listed);
  // A field that names identities may or may not hold for an identity netatlas does not know.
  const named = src.unknown
    ? [s.principals, s.notPrincipals, s.namespaces, s.notNamespaces, s.serviceAccounts, s.notServiceAccounts, s.trustDomains, s.notTrustDomains].some(listed)
      ? ['depends' as const]
      : []
    : [
        ...identity(src.principal, s.principals, s.notPrincipals),
        ...identity(src.namespace, s.namespaces, s.notNamespaces),
        ...accounts(src, policyNs, s.serviceAccounts, s.notServiceAccounts),
        ...identity(src.trustDomain, s.trustDomains, s.notTrustDomains),
      ];
  return all([...named, ...(perRequest ? ['depends' as const] : []), ...unknown(s, SOURCE_FIELDS)]);
}

function operationLabel(o: IstioOperation): string {
  const values = (prefix: string, vs: readonly string[] | undefined) => (listed(vs) ? [`${prefix}${vs.join(',')}`] : []);
  const label = [
    ...values('', o.methods),
    ...values('not ', o.notMethods),
    ...values('', o.paths),
    ...values('not ', o.notPaths),
    ...values('host ', o.hosts),
    ...values('not host ', o.notHosts),
    ...values('port ', o.ports),
    ...values('not port ', o.notPorts),
  ].join(' ');
  return label || ANY_REQUEST;
}

/**
 * A DENY rule denies only the requests its operation matches: "Deny a request if it matches any of the
 * rules" (https://istio.io/latest/docs/reference/config/security/authorization-policy/). Methods, paths
 * and hosts are known only from each request, and netatlas shows ports without checking them, so a DENY
 * operation that names any of them depends on the request; the ALLOW edge carries them in its label.
 */
function operationMatch(o: IstioOperation, action: Action): Match {
  const named = [o.methods, o.notMethods, o.paths, o.notPaths, o.hosts, o.notHosts, o.ports, o.notPorts].some(listed);
  return all([action === 'DENY' && named ? 'depends' : 'yes', ...unknown(o, OPERATION_FIELDS)]);
}

// What ztunnel cannot read, as Istio 1.32 turns a selector policy into ztunnel's form
// (pilot/pkg/serviceregistry/ambient/authorization.go: httpOperations, httpSources, l4WhenAttributes;
// https://istio.io/latest/docs/ambient/usage/l4-policy/, "Policies with Layer 7 conditions").
const HTTP_OPERATION = ['hosts', 'notHosts', 'methods', 'notMethods', 'paths', 'notPaths'];
const HTTP_SOURCE = ['requestPrincipals', 'notRequestPrincipals', 'remoteIpBlocks', 'notRemoteIpBlocks'];
const L4_CONDITIONS = new Set(['source.ip', 'source.namespace', 'source.principal', 'destination.ip', 'destination.port']);
// handleRule builds ztunnel's source match from ipBlocks, namespaces, serviceAccounts and principals
// only, so it drops a source's trust domains for either action, and flags nothing.
const TRUST_DOMAINS = ['trustDomains', 'notTrustDomains'];

const names = (o: object, keys: readonly string[]) => keys.some((k) => listed((o as Record<string, readonly string[] | undefined>)[k]));
const without = <T extends object>(o: T, keys: readonly string[]): T => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k))) as T;
const isEmpty = (o: object) => Object.values(o).every((v) => v === undefined || (Array.isArray(v) && v.length === 0));

/**
 * One rule as ztunnel enforces it at an ambient destination, on calls straight from their caller and on those a waypoint
 * passes on alike, or undefined when it never matches. An ALLOW rule with an HTTP attribute is dropped. A DENY rule loses its HTTP attributes,
 * and either rule loses its sources' trust domains. An entry left with nothing matches nothing, so a list
 * of such entries, or an HTTP condition, makes the whole rule never match (Istio's isMatchEmpty: "An
 * empty match sent to ztunnel is skipped").
 */
function forZtunnel(rule: IstioRule, action: Action): IstioRule | undefined {
  const from = rule.from ?? [], to = rule.to ?? [], when = rule.when ?? [];
  const httpWhen = when.some((c) => !L4_CONDITIONS.has(c.key));
  const http = httpWhen || from.some((f) => names(f.source ?? {}, HTTP_SOURCE)) || to.some((t) => names(t.operation ?? {}, HTTP_OPERATION));
  if (http && (action === 'ALLOW' || httpWhen)) return undefined;
  const strip = <E extends object>(entries: readonly E[], key: 'source' | 'operation', http: readonly string[]): E[] | undefined => {
    const kept = entries.flatMap((e) => {
      const inner = (e as Record<string, object | undefined>)[key] ?? {};
      if (!names(inner, http)) return [e];
      const left = without(inner, http);
      return isEmpty(left) ? [] : [{ ...e, [key]: left }];
    });
    return entries.length && !kept.length ? undefined : kept;
  };
  const keptFrom = strip(from, 'source', http ? [...HTTP_SOURCE, ...TRUST_DOMAINS] : TRUST_DOMAINS), keptTo = http ? strip(to, 'operation', HTTP_OPERATION) : to;
  if (!keptFrom || !keptTo) return undefined;
  return { ...rule, ...(rule.from ? { from: keptFrom } : {}), ...(rule.to ? { to: keptTo } : {}) };
}

/**
 * Whether one rule holds for every request from `src`, for none, or depends on the request; and what it allows. `ztunnel`
 * says the proxy that enforces it is ztunnel, at a pod in ambient mode; a sidecar or a waypoint reads the whole rule.
 */
function ruleMatch(written: IstioRule, src: Source, ztunnel: boolean, policyNs: string, action: Action): { match: Match; label: string } {
  const rule = ztunnel ? forZtunnel(written, action) : written;
  if (!rule) return { match: 'no', label: ANY_REQUEST };
  const from = rule.from ?? [], to = rule.to ?? [];
  const source = from.length ? any(from.map((f) => all([sourceMatch(f.source ?? {}, src, policyNs), ...unknown(f, FROM_FIELDS)]))) : 'yes';
  const operation = to.length ? any(to.map((t) => all([operationMatch(t.operation ?? {}, action), ...unknown(t, TO_FIELDS)]))) : 'yes';
  // Any condition depends on the request, so a field netatlas does not know inside one changes nothing.
  const when: Match = rule.when?.length ? 'depends' : 'yes';
  const operations = to.map((t) => t.operation ?? {});
  return {
    match: all([source, operation, when, ...unknown(rule, RULE_FIELDS)]),
    label: operations.length ? operations.map(operationLabel).join('; ') : ANY_REQUEST,
  };
}

/**
 * A policy attached by targetRef or targetRefs instead of by a selector: no sidecar or ztunnel applies it, only the
 * waypoint or Gateway it names ("TargetRef is not intended for ztunnel", authorization.go; policyattachment.go), so
 * it never takes part in the evaluation by selector.
 */
export const attachedByTarget = (p: AuthorizationPolicyObject): boolean => targetsOf(p).length > 0;

/**
 * Whether a selector policy applies to pods of this namespace and labels: one in the root namespace
 * applies across the mesh, and one without a selector to its whole namespace. A waypoint ignores every selector
 * policy ("selector policies will be ignored", https://istio.io/latest/docs/reference/config/security/authorization-policy/).
 */
export function appliesTo(p: AuthorizationPolicyObject, rootNamespace: string, pod: { readonly namespace: string } & ProxySigns): boolean {
  return (p.metadata.namespace === rootNamespace || p.metadata.namespace === pod.namespace) && matchesSelector({ matchLabels: p.spec.selector?.matchLabels ?? {} }, pod.labels) && !isWaypoint(pod);
}

/**
 * Whether these policies, applied together at one proxy, restrict who may call through it: a CUSTOM or DENY policy
 * with a rule, or ALLOW policies none of which has an empty rule. ALLOW policies add up, so one with an empty rule lets
 * every request in, and a CUSTOM or DENY policy with no rule matches nothing.
 */
export function restrictsCallers(policies: readonly AuthorizationPolicyObject[]): boolean {
  const of = (action: string) => policies.filter((p) => (p.spec.action ?? 'ALLOW') === action);
  const allow = of('ALLOW');
  return [...of('CUSTOM'), ...of('DENY')].some((p) => (p.spec.rules ?? []).length > 0) || (allow.length > 0 && !allow.some((p) => (p.spec.rules ?? []).some(isEmpty)));
}

const add = (m: Map<string, PolicyRef[]>, key: string, refs: readonly PolicyRef[]) => m.set(key, [...(m.get(key) ?? []), ...refs]);

/** A pair of workloads as the result's pair lists key it. */
const pairKey = (from: string, to: string) => JSON.stringify([from, to]);

const byPair = (a: { readonly from: string; readonly to: string }, b: { readonly from: string; readonly to: string }) => compareText(a.from, b.from) || compareText(a.to, b.to);

/** What one rule lets in, as an edge says it without its ends and its way in. */
type Grant = Pick<IstioEdge, 'label' | 'via' | 'mayRefuse' | 'depends'>;
/** What the policies at one proxy do to the calls from one identity: refused, or let in with these grants. */
type Judged = { readonly refused: true } | { readonly refused: false; readonly grants: readonly Grant[] };

const REFUSED: Judged = { refused: true };
/** No policy decides: every request gets in, and no edge says so. */
const NOTHING_DECIDES: Judged = { refused: false, grants: [{ label: ANY_REQUEST, via: [] }] };

const rulesOf = (p: AuthorizationPolicyObject) => p.spec.rules ?? [];
const sameJudged = (a: Judged, b: Judged) => JSON.stringify(a) === JSON.stringify(b);
/** Whether an edge says a grant: one an ALLOW policy gives, or one a CUSTOM or DENY policy may refuse. Where nothing decides, no edge is drawn. */
const drawn = (g: Grant) => g.via.length > 0 || !!g.mayRefuse?.length;

/**
 * What the policies applied together at one proxy do to the calls from `src`, in Istio's order: CUSTOM, then DENY, then
 * ALLOW. `ztunnel` says the proxy is ztunnel, at a pod in ambient mode.
 */
function judge(policies: readonly AuthorizationPolicyObject[], src: Source, ztunnel: boolean): Judged {
  const of = (action: string) => policies.filter((p) => (p.spec.action ?? 'ALLOW') === action);
  const custom = of('CUSTOM'), deny = of('DENY'), allow = of('ALLOW');
  const holds = (p: AuthorizationPolicyObject, action: Action) => any(rulesOf(p).map((rule) => ruleMatch(rule, src, ztunnel, p.metadata.namespace, action).match));
  // A CUSTOM policy that may apply hands the request to an external service, so the answer depends on
  // it. Istio never sends one to ztunnel ("ztunnel does not support the CUSTOM action",
  // convertAuthorizationPolicy), so on an ambient destination it decides nothing.
  const deciding = ztunnel ? [] : custom.filter((p) => holds(p, 'ALLOW') !== 'no');
  const denied = deny.map((p) => [p, holds(p, 'DENY')] as const);
  if (denied.some(([, m]) => m === 'yes')) return REFUSED;
  // The policies that may decide against the call are named on its edge apart from the ALLOW policies that let it
  // in: a CUSTOM or DENY policy only refuses. Istio builds a CUSTOM policy and a DENY policy into RBAC_DENY filters
  // and only ALLOW policies into an RBAC_ALLOW filter, and none at all from no ALLOW policy, so a workload no ALLOW
  // policy selects lets in every request nothing refuses (pilot/pkg/security/authz/builder/builder.go:186, 200,
  // 205 and 284-287 at 1.32.0).
  const refusers = [...deciding, ...denied.filter(([, m]) => m === 'depends').map(([p]) => p)].map(refOf);
  const mayRefuse = refusers.length ? { mayRefuse: refusers } : {};
  const depends = (m: Match): Pick<Grant, 'depends'> => (m === 'depends' || refusers.length ? { depends: DEPENDS } : {});
  if (!allow.length) return { refused: false, grants: [{ label: ANY_REQUEST, via: [], ...mayRefuse, ...depends('yes') }] };
  // An ALLOW policy with no rules matches nothing, so it denies every call.
  const grants = allow.flatMap((p) =>
    rulesOf(p).flatMap((rule): Grant[] => {
      const m = ruleMatch(rule, src, ztunnel, p.metadata.namespace, 'ALLOW');
      return m.match === 'no' ? [] : [{ label: m.label, via: [refOf(p)], ...mayRefuse, ...depends(m.match) }];
    }),
  );
  return grants.length ? { refused: false, grants } : REFUSED;
}

/**
 * A call through a waypoint, which Istio judges in two steps: the waypoint's policies, then the callee's at its pods. It
 * gets in only where both steps let it in, by both steps' ALLOW policies, and depends on the request where either step
 * does. Its label is what the first step lets in, or the second's where the first lets in every request; where both
 * narrow the requests, only those both name get in, which no one label says.
 */
function bothSteps(first: Judged, second: Judged): Judged {
  if (first.refused || second.refused) return REFUSED;
  return {
    refused: false,
    grants: first.grants.flatMap((g1) =>
      second.grants.map((g2): Grant => {
        const mayRefuse = [...(g1.mayRefuse ?? []), ...(g2.mayRefuse ?? [])];
        const narrowedTwice = g1.label !== ANY_REQUEST && g2.label !== ANY_REQUEST;
        return {
          label: g1.label === ANY_REQUEST ? g2.label : g1.label,
          via: [...g1.via, ...g2.via],
          ...(mayRefuse.length ? { mayRefuse } : {}),
          ...(g1.depends || g2.depends || narrowedTwice ? { depends: DEPENDS } : {}),
        };
      }),
    ),
  };
}

/**
 * One of these answers holds, and netatlas cannot tell which: their answer where they agree, and otherwise what any of
 * them lets in, each depending on the request. Every refused answer is the same, so answers that differ hold one that is
 * not refused, and every such answer has a grant: the early return is the only refused answer, given where every one
 * refuses.
 */
function oneOf(answers: readonly Judged[]): Judged {
  const [first = NOTHING_DECIDES, ...rest] = answers;
  if (rest.every((x) => sameJudged(x, first))) return first;
  return { refused: false, grants: answers.flatMap((x) => (x.refused ? [] : x.grants)).map((g) => ({ ...g, depends: DEPENDS })) };
}

/** Whether these grants let in every request for certain: one of them is for any request and depends on nothing. */
const letsInAny = (grants: readonly Grant[]) => grants.some((g) => g.label === ANY_REQUEST && !g.depends);

/**
 * A call addressed to a pod, as the waypoint judges it without and with the policies attached to the Services that
 * reach the pod: Istio 1.32.0's code applies the narrower reading, and its documentation does not say which (WayThrough's
 * `wider`), so the answer is one that holds under either. Where both readings let in any request, the call gets in
 * whichever applies: it is allowed, by the policies of both, each once, and those are the wider reading's grants.
 * Neither reading then has a CUSTOM or DENY policy that may refuse, which would make every grant depend on the request,
 * so each ALLOW policy gives the same grants in both, and the narrower reading's are among the wider one's, in the same
 * order; where it has no ALLOW policy, its one grant names none and adds nothing to the wider one's any request. The
 * wider reading lists its grants in the order the way to the Service does, so the two ways agree. Anything narrower in
 * either reading is oneOf's.
 */
function eitherReading(narrower: Judged, wider: Judged): Judged {
  return !narrower.refused && !wider.refused && letsInAny(narrower.grants) && letsInAny(wider.grants) ? wider : oneOf([narrower, wider]);
}

/**
 * Istio's order: CUSTOM, then DENY, then ALLOW. AUDIT only logs. A policy attached by targetRef or targetRefs is applied
 * by the waypoint it names, so it judges only the calls that pass that waypoint, before the callee's selector policies.
 */
export function evaluateAuthorizationPolicies(r: ClusterResources): IstioResult {
  const applied = new Map<string, PolicyRef[]>(), notEnforced = new Map<string, PolicyRef[]>(), edges: IstioEdge[] = [];
  const refusersOnly = new Map<string, PolicyRef[]>(), allowed = new Set<string>();
  // The ALLOW policies with an empty rule, and the CUSTOM and DENY policies of every class in the mesh, per workload.
  const everyRequest = new Map<string, PolicyRef[]>(), refusing = new Map<string, PolicyRef[]>();
  // The DENY policies with an empty rule per workload, and how many of its classes in the mesh have one.
  const refuseEvery = new Map<string, { refs: PolicyRef[]; classes: number }>();
  if (r.authorizationPolicies === 'not-installed') {
    return {
      applied,
      notEnforced,
      notEvaluated: [],
      edges,
      denied: [],
      deniedStraight: [],
      waysDisagree: [],
      refusesWaypoint: new Map(),
      withoutAllow: refusersOnly,
      allowSelected: allowed,
      allowEvery: new Map(),
      denyEvery: new Map(),
    };
  }
  const { rootNamespace, trustDomain } = r.istioSettings;
  const classes = podClasses(r.pods);
  // The class pairs refused, counted per pair of workloads: the workloads' pair is refused only when all are. Those
  // refused straight to the callee's pods are counted apart: a measured call that names the callee went that way.
  const refused = new Map<string, { from: string; to: string; classes: number }>(), refusedStraight = new Map<string, { from: string; to: string; classes: number }>();
  const count = (m: typeof refused, a: PodClass, b: PodClass) => {
    const k = pairKey(a.workloadId, b.workloadId);
    m.set(k, { from: a.workloadId, to: b.workloadId, classes: (m.get(k)?.classes ?? 0) + 1 });
  };
  const disagree = new Map<string, { from: string; to: string }>();
  // Per callee workload and waypoint: how many classes of the callee the waypoint reaches, and how many of them refuse its identity.
  const fromWaypoints = new Map<string, { workload: string; waypoint: string; classes: number; refused: number }>();
  // Istio only logs what a policy in dry-run mode would have decided (`counts`), so it refuses and allows nothing, as
  // AUDIT does.
  const policies = r.authorizationPolicies.filter((p) => !attachedByTarget(p) && counts(p));
  // `principals`, `namespaces`, `serviceAccounts` and `trustDomains` are "derived from the peer
  // certificate" and need mutual TLS (https://istio.io/latest/docs/reference/config/security/authorization-policy/,
  // Source). A pod outside the mesh calls in plain text with no peer certificate, so all four are
  // empty (PLAIN_SOURCE): they never match it, not even '*', and their `not` forms always hold for it.
  const sourceOf = (namespace: string, account: string): Source => ({ principal: `${trustDomain}/ns/${namespace}/sa/${account}`, namespace, serviceAccount: `${namespace}/${account}`, trustDomain });
  for (const b of classes) {
    const applies = policies.filter((p) => appliesTo(p, rootNamespace, b));
    const enforced = b.mesh !== 'none';
    if (applies.length) {
      add(applied, b.workloadId, applies.map(refOf));
      if (!enforced) add(notEnforced, b.workloadId, applies.map(refOf));
      else {
        const of = (action: string) => applies.filter((p) => (p.spec.action ?? 'ALLOW') === action);
        const custom = of('CUSTOM'), deny = of('DENY'), allow = of('ALLOW');
        if (allow.length) allowed.add(b.workloadId);
        else add(refusersOnly, b.workloadId, [...custom, ...deny].map(refOf));
        add(refusing, b.workloadId, [...custom, ...deny].map(refOf));
        const matchEvery = allow.filter((p) => rulesOf(p).some(isEmpty));
        if (matchEvery.length) add(everyRequest, b.workloadId, matchEvery.map(refOf));
        // forZtunnel leaves an empty rule as it is and never empties one that names something, so the test holds for ztunnel too.
        const refuseAll = deny.filter((p) => rulesOf(p).some(isEmpty));
        if (refuseAll.length) {
          const seen = refuseEvery.get(b.workloadId);
          refuseEvery.set(b.workloadId, { refs: [...(seen?.refs ?? []), ...refuseAll.map(refOf)], classes: (seen?.classes ?? 0) + 1 });
        }
      }
    }
    const ways = ambientWaysIn(r, b.workloadId, b), everyCaller = untoldForEveryCaller(r, b);
    // Nothing decides a call straight to pods whose proxy enforces no policy, so only a way through a waypoint is left.
    if (!(enforced && applies.length) && !ways.through.length) continue;
    const atPods = (src: Source): Judged => (enforced ? judge(applies, src, b.mesh === 'ambient') : NOTHING_DECIDES);
    // The second step of a call through a waypoint is the same whoever called: the pods see the waypoint's identity, not
    // the caller's ("Waypoint proxies do not impersonate the identity of the source workload",
    // https://istio.io/latest/docs/ambient/usage/l4-policy/), that of a service account of its pods, or one netatlas does
    // not know when it sees no pod of the waypoint.
    const second = new Map(
      [...new Set(ways.through.map((w) => w.waypoint))].map((waypoint) => {
        const accounts = waypointAccounts(r, waypoint);
        return [waypoint, oneOf((accounts.length ? accounts.map((x) => sourceOf(x.namespace, x.serviceAccount)) : [UNKNOWN_SOURCE]).map(atPods))] as const;
      }),
    );
    for (const [waypoint, judged] of second) {
      const k = pairKey(b.workloadId, waypoint), seen = fromWaypoints.get(k);
      fromWaypoints.set(k, { workload: b.workloadId, waypoint, classes: (seen?.classes ?? 0) + 1, refused: (seen?.refused ?? 0) + (judged.refused ? 1 : 0) });
    }
    // The first step: the waypoint reads each policy's whole rule, as a sidecar does. Istio 1.32.0's code applies no
    // Service's policies to a call addressed to a pod, and its documentation does not say so, so such a call is judged
    // both ways (WayThrough's `wider`).
    const first = (w: WayThrough, src: Source): Judged => {
      const narrower = judge(w.policies, src, false);
      return w.wider ? eitherReading(narrower, judge(w.wider, src, false)) : narrower;
    };
    for (const a of classes) {
      if (a.workloadId === b.workloadId) continue;
      const outside = a.mesh === 'none';
      const src = outside ? PLAIN_SOURCE : sourceOf(a.namespace, a.serviceAccount);
      const plain = outside ? ({ plainText: PLAIN_TEXT } as const) : {};
      // A caller in ambient mode takes the ways its ztunnel sends it by. An ingress gateway with a proxy may pass the
      // waypoint of a Service that asks it to, where istiod's ENABLE_INGRESS_WAYPOINT_ROUTING, which netatlas does not
      // read, sends it there. A caller with a sidecar, a gateway otherwise, and a pod outside the mesh go straight to the
      // pods ("Inbound", https://istio.io/latest/docs/ambient/architecture/data-plane/; "Ingress gateways and waypoints",
      // https://istio.io/latest/docs/ambient/usage/waypoint/; https://istio.io/latest/docs/ambient/migrate/migrate-policies/).
      const ingressGateway = !outside && a.mesh !== 'ambient' && isIngressGateway(a);
      const mayPass = (way: { readonly ingress: boolean }) => a.mesh === 'ambient' || (ingressGateway && way.ingress);
      const through = ways.through.filter(mayPass);
      const ingress = ingressGateway && through.length > 0;
      const hasStraight = a.mesh !== 'ambient' || ways.straight;
      const straight = atPods(src);
      if (straight.refused) count(refusedStraight, a, b);
      const emit = (grants: readonly Grant[], way?: IstioEdge['way'], unsure = false) => {
        for (const g of grants) if (drawn(g)) edges.push({ from: a.workloadId, to: b.workloadId, ...g, ...(unsure ? { depends: DEPENDS } : {}), ...plain, ...(way ? { way } : {}) });
      };
      // Where every way netatlas judges refuses the call, a way it cannot judge (`untold`) that the caller may take, by
      // the same rule as a way through, may still let it in: the pair is then not refused for certain, and a recorded
      // call into it cannot be judged, as where the ways differ. A caller in the mesh with any proxy takes the way an
      // entry's addresses give (`untoldForEveryCaller`); a pod outside the mesh calls the address in plain text anyway,
      // which its way straight already judges.
      const untold = ways.untold.some(mayPass) || (everyCaller && !outside);
      const refuse = () => {
        if (untold) disagree.set(pairKey(a.workloadId, b.workloadId), { from: a.workloadId, to: b.workloadId });
        else count(refused, a, b);
      };
      if (!through.length) {
        if (straight.refused) refuse();
        else emit(straight.grants);
        continue;
      }
      const judged = through.map((w) => ({ w, answer: bothSteps(first(w, src), second.get(w.waypoint) ?? NOTHING_DECIDES) }));
      const answers = [...(hasStraight ? [straight] : []), ...judged.map((x) => x.answer)];
      const differ = answers.some((x) => !sameJudged(x, answers[0] ?? x));
      if (differ) disagree.set(pairKey(a.workloadId, b.workloadId), { from: a.workloadId, to: b.workloadId });
      // A pair is refused only where every way in its caller may take refuses it.
      if (answers.every((x) => x.refused)) refuse();
      // Which way an ingress gateway's call to the Service takes is istiod's setting, so where its ways differ, none of
      // its edges holds for certain.
      const unsure = ingress && differ;
      if (hasStraight && !straight.refused) emit(straight.grants, STRAIGHT, unsure);
      for (const [waypoint, group] of Map.groupBy(judged, (x) => x.w.waypoint)) {
        // The ways through one waypoint that all give the same answer are one edge.
        const [lead, ...others] = group;
        const merged = lead !== undefined && others.length > 0 && others.every((x) => sameJudged(x.answer, lead.answer));
        for (const { w, answer } of merged ? [lead] : group) {
          if (answer.refused) continue;
          const to = w.service !== undefined ? `, to Service ${w.service}` : w.serviceEntry !== undefined ? `, to ServiceEntry ${w.serviceEntry}` : ', to its pods';
          const note: `through waypoint ${string}` = `through waypoint ${waypointText(waypoint)}${merged ? '' : to}`;
          emit(answer.grants, ingress ? `${note}, if istiod sends ingress calls through waypoints` : note, unsure);
        }
      }
    }
  }
  const perWorkload = new Map<string, number>();
  for (const c of classes) perWorkload.set(c.workloadId, (perWorkload.get(c.workloadId) ?? 0) + 1);
  const classCount = (workloadId: string) => perWorkload.get(workloadId) ?? 0;
  const refusedPairs = (m: typeof refused) =>
    [...m.values()]
      .filter((p) => p.classes === classCount(p.from) * classCount(p.to))
      .map(({ from, to }) => ({ from, to }))
      .sort(byPair);
  return {
    applied: byWorkload(applied),
    notEnforced: byWorkload(notEnforced),
    notEvaluated: uniqueRefs(r.authorizationPolicies.filter((p) => targetOutcomes(r, p).some((o) => o.kind === 'not-applied')).map(refOf)),
    edges: mergeIstioEdges(edges),
    denied: refusedPairs(refused),
    deniedStraight: refusedPairs(refusedStraight),
    waysDisagree: [...disagree.values()].sort(byPair),
    refusesWaypoint: new Map(
      [...Map.groupBy([...fromWaypoints.values()].filter((x) => x.refused === x.classes), (x) => x.workload)]
        .sort(([a], [b]) => compareText(a, b))
        .map(([id, list]) => [id, list.map((x) => x.waypoint).sort(compareText)] as const),
    ),
    withoutAllow: byWorkload(new Map([...refusersOnly].filter(([id]) => !allowed.has(id)))),
    allowSelected: allowed,
    allowEvery: new Map(
      [...byWorkload(everyRequest)].map(([id, allow]) => [id, { allow, refusers: uniqueRefs(refusing.get(id) ?? []) }] as const),
    ),
    // A pod outside the mesh, or one no such policy selects, still lets callers in, so every class of the workload needs one.
    denyEvery: byWorkload(new Map([...refuseEvery].filter(([id, e]) => e.classes === classCount(id)).map(([id, e]) => [id, e.refs] as const))),
  };
}

/** The policies that apply to the workload and that a proxy of it enforces: one of a workload outside the mesh decides nothing. */
export function enforcedPolicies(istio: IstioResult, workloadId: string): PolicyRef[] {
  const notEnforced = istio.notEnforced.get(workloadId) ?? [];
  return (istio.applied.get(workloadId) ?? []).filter((a) => !notEnforced.some((n) => n.kind === a.kind && n.namespace === a.namespace && n.name === a.name));
}

const byWorkload = (m: Map<string, PolicyRef[]>): ReadonlyMap<string, readonly PolicyRef[]> =>
  new Map([...m].sort(([a], [b]) => compareText(a, b)).map(([w, refs]) => [w, uniqueRefs(refs)] as const));

/** One edge per (from, to, label, way), sorted by them. It depends on the request only if every rule behind it does. */
function mergeIstioEdges(edges: readonly IstioEdge[]): IstioEdge[] {
  const byKey = new Map<string, IstioEdge>();
  for (const e of edges) {
    const k = JSON.stringify([e.from, e.to, e.label, e.way ?? '']), seen = byKey.get(k);
    if (!seen) byKey.set(k, e);
    else {
      const { depends: _depends, mayRefuse: _mayRefuse, ...rest } = seen;
      const refusers = [...(seen.mayRefuse ?? []), ...(e.mayRefuse ?? [])];
      byKey.set(k, { ...rest, via: [...seen.via, ...e.via], ...(refusers.length ? { mayRefuse: refusers } : {}), ...(seen.depends && e.depends ? { depends: DEPENDS } : {}) });
    }
  }
  return [...byKey.values()]
    .sort((a, b) => compareText(a.from, b.from) || compareText(a.to, b.to) || compareText(a.label, b.label) || compareText(a.way ?? '', b.way ?? ''))
    .map((e) => ({ ...e, via: uniqueRefs(e.via), ...(e.mayRefuse ? { mayRefuse: uniqueRefs(e.mayRefuse) } : {}) }));
}

/**
 * Why Istio lets a call in where no ALLOW policy selects the callee, as every view says it: "If there are no ALLOW
 * policies for the workload, allow the request" once no CUSTOM or DENY policy refuses it (istio/api
 * security/v1beta1/authorization_policy.proto:28-33 at 97748e4). Those policies allow nothing, so they are named
 * only as not refusing the call. `callee` is how the text names the workload called.
 */
export function noAllowPolicyText(callee: string, refusers: readonly PolicyRef[]): string {
  return `no ALLOW policy selects ${callee}, so Istio lets in every request that ${refusersPhrase(refusers)}`;
}

/** The CUSTOM and DENY policies named as not refusing, with the verb agreeing: `mesh-deny-admin and recommender-deny do not refuse`. */
export function refusersPhrase(refusers: readonly PolicyRef[]): string {
  return `${joinNames(refusers.map((r) => r.name))} ${refusers.length === 1 ? 'does' : 'do'} not refuse`;
}
