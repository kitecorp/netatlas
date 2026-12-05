// What Kubescape's node agent saw each workload do, from the container profiles of one poll (profiles.ts): the state of
// each workload's record, who called it, what it called and the addresses outside the cluster it called, each call
// judged per protocol and port against the NetworkPolicies and Istio's policies, with the marks docs/connections.md
// gives a line on the map ("Its four looks"). Kubescape records a call only while it learns a container, so every list
// here is what it saw while it learned, and an empty one is "none seen while Kubescape learned", with the window.
import { blockAdmits } from './cidr';
import { compareText, OUTSIDE, workloadIdOf, type PodClass } from './classes';
import { count, forbidden, joinNames, unreadNetworkPolicyKinds, workloadText } from './format';
import { HIDDEN, type ClusterGraph, type DetailLine, type GraphEdge, type WorkloadNode } from './graph';
import { ANY_REQUEST, enforcedPolicies, evaluateAuthorizationPolicies, type IstioResult } from './istio';
import { isAbout, ISTIO_CONTAINERS, type Unreadable } from './kubescape';
import { servesIstiod } from './istio-proxies';
import { isKubeDns, ISTIOD_XDS, KUBE_DNS_TEXT } from './mesh-egress';
import { NAMESPACE_NAME } from './netpol';
import { networkEvaluator, type NetworkEvaluator } from './network';
import { addressText, nameKey, OBSERVED_WORDS, oneOfWorkloads, sawTheNameText, STILL_LEARNING, UNTIL, type ObservedLine, type ObservedMark, type OutsideDestination } from './observed-common';
import { istioLayer, istioVerdict, netpolVerdict, type Outcome } from './outbound-mode';
import { admits, isProtocol, NONE, union } from './ports';
import { PROFILE_TOO_LARGE, type ConnectionsData, type Neighbour, type ProfileRecord } from './profiles';
import { matchesSelector } from './selectors';
import { classPairs, isNetworkLine } from './traffic';
import type { ClusterResources, LabelSelector, Labels, PodInfo, Protocol } from './types';

// The marks, their words, a line and an outside destination live in observed-common.ts, which the map's flow and the
// panel's detail read too; they are this model's words, so it names them as well.
export { OBSERVED_WORDS, UNTIL, type ObservedLine, type ObservedMark, type OutsideDestination } from './observed-common';

/**
 * A container of the workload whose calls Kubescape did not record, with Kubescape's word for why; `word` null: no current
 * profile netatlas could read. `unreadable` is set only where Kubescape wrote a profile and netatlas could not read it,
 * with the reason (profiles.ts).
 */
export type NotRecorded = { readonly container: string; readonly word: string | null; readonly unreadable?: string };

/**
 * Where a workload's record stands, from its own containers' and its sidecar's current profiles: the states the panel's
 * section Kubescape saw names (docs/connections.md, "The state of the record").
 */
export type RecordState =
  | { readonly kind: 'still-learning'; readonly until: string }
  | { readonly kind: 'started-late' }
  | { readonly kind: 'complete' }
  | { readonly kind: 'not-recorded'; readonly containers: readonly NotRecorded[] }
  | { readonly kind: 'no-record' };

export interface ObservedWorkload {
  readonly id: string;
  readonly state: RecordState;
  /** The learning period, as Kubescape's label writes it (`5m`); empty when the workload has no current record. */
  readonly window: string;
  /** Its own init containers with no current record, which count as recorded late. */
  readonly initWithoutRecord: readonly string[];
  /** Its pods run Istio's sidecar and Kubescape has no current record of it, which holds a meshed workload's calls. */
  readonly sidecarWithoutRecord: boolean;
  readonly calledIt: readonly DetailLine[];
  /** The calls into it from addresses outside the cluster, which draw no line and are no outside destination. */
  readonly calledFromOutside: readonly DetailLine[];
  readonly itCalled: readonly DetailLine[];
  /** A sentence for each selector of its record that matches several running workloads or none. */
  readonly selectors: readonly string[];
  /** The calls a policy lets in or out that its record does not hold; null unless Kubescape watched it from the start. */
  readonly allowedNotSeen: readonly DetailLine[] | null;
  /** Why a complete record lists no calls allowed and not seen, shown in place of ALLOWED_NOT_SEEN_ONLY_COMPLETE; null otherwise. */
  readonly allowedNotSeenNote: string | null;
  /** Istio's containers that have a record, each with its state and its own traffic, which draws no line. */
  readonly istio: readonly { readonly container: string; readonly state: string; readonly calls: readonly DetailLine[] }[];
  /** Its profiles of a version that no longer runs, which list no call. */
  readonly earlierRecords: number;
  /** Whether its suggested NetworkPolicy is offered for review: only a record that ended, from the start or late. */
  readonly offered: boolean;
  /** Its calls between workloads, either way, and to and from addresses outside, so that a draft policy can be judged against them (policy-effect.ts). */
  readonly calls: readonly SeenCall[];
}

/**
 * One call of a workload's record, with the words a list of calls names it by. Each end is a workload's id or an address
 * outside the cluster; `judgeObserved` reads the calls from a workload, and a call in from an address is judged on the
 * callee's ingress alone.
 */
export interface SeenCall {
  readonly from: string | { readonly address: string };
  readonly to: string | { readonly address: string };
  readonly protocol: string;
  readonly port: number;
  /** `traffic / server, TCP 8080` or `172.18.0.3, TCP 8078` for a call it made; `from traffic / client, TCP 8080` or `from 10.244.0.1, TCP 15021` for one it took. */
  readonly text: string;
}

const STARTED_LATE = 'Kubescape started watching after these containers were already running: a connection opened before then and kept open is not here.';

export const NO_RECORD = 'Kubescape has no record of this workload. It records a container a few minutes after it sees it start, and skips the workloads it is told to ignore.';

/** The words of an empty list of calls. */
export const NONE_SEEN = 'None seen while Kubescape learned.';

/**
 * What an empty list of calls says: with no record of the workload, its lists hold only what other workloads' records
 * say of it, so an empty one says nothing of what Kubescape learned of it.
 */
export const emptyCallsText = (state: RecordState): string => (state.kind === 'no-record' ? "None in other workloads' records." : NONE_SEEN);

/** The title of the calls a policy allows that Kubescape did not see. */
export const ALLOWED_NOT_SEEN = 'Allowed by a policy, not seen while Kubescape learned';

export const ALLOWED_NOT_SEEN_ONLY_COMPLETE = 'netatlas lists the allowed calls Kubescape did not see only for a workload it watched from the start.';

const ALLOWED_NOT_SEEN_UNMATCHED =
  'netatlas lists the allowed calls Kubescape did not see only when it can match each peer of the record: one names labels no running workload has.';

/** `1 record netatlas could not read names no workload it shows.`; null for none. */
const unshownText = (n: number): string | null =>
  n === 0 ? null : `${count(n, 'record', 'records')} netatlas could not read ${n === 1 ? 'names' : 'name'} no workload it shows.`;

export const SIDECAR_WITHOUT_RECORD =
  "Kubescape has no record of the sidecar istio-proxy. In a mesh the sidecar makes the workload's calls, so calls may be missing here.";

/** The panel's last line on a workload with a record, the window as the label gives it. */
export const WINDOW_LINE = (window: string): string =>
  `Kubescape records a call when a connection opens, and only while it learns a container: ${window} from the container's start. A call missing here may still happen: made less often, made after that, or over a connection that was already open when Kubescape started watching.`;

/** `1 record from an earlier version of this workload is left out.` */
export const earlierText = (n: number): string => `${count(n, 'record', 'records')} from an earlier version of this workload ${n === 1 ? 'is' : 'are'} left out.`;

/** The sentence an init container with no record adds to the state's. */
export const initWithoutRecordSentence = (name: string): string =>
  `Kubescape has no record of the init container ${name}: it finished before Kubescape started watching, or ran too briefly.`;

/** One container not recorded, in Kubescape's words; `too-large` is said in full (the board). */
export function notRecordedSentence(n: NotRecorded): string {
  if (n.unreadable !== undefined) {
    return n.unreadable === PROFILE_TOO_LARGE ? `Kubescape's record of ${n.container} is ${PROFILE_TOO_LARGE}.` : `netatlas cannot read Kubescape's record of ${n.container}: ${n.unreadable}.`;
  }
  if (n.word === null) return `Kubescape has no record of ${n.container}.`;
  const word = n.word === TOO_LARGE ? 'Kubescape stopped recording: the record reached its size limit' : n.word;
  return `Kubescape did not record ${n.container}: ${word}.`;
}

/**
 * The state in one sentence, with UNTIL where the view writes the time a record still learning ends. null for a record
 * not recorded, which the view says container by container (`notRecordedSentence`). The init containers' and the
 * sidecar's sentences follow it.
 */
export function stateSentence(w: Pick<ObservedWorkload, 'state' | 'window'>): string | null {
  switch (w.state.kind) {
    case 'still-learning':
      return `Still learning until about ${UNTIL}: the calls below are what Kubescape saw so far.`;
    case 'started-late':
      return STARTED_LATE;
    case 'complete':
      return `Kubescape watched these containers from their start for ${w.window}.`;
    case 'not-recorded':
      return null;
    case 'no-record':
      return NO_RECORD;
  }
}

/** `traffic / server, TCP 8080`: a call by its peer and port. */
const callText = (peer: string, protocol: string, port: number): string => `${peer}, ${protocol} ${port}`;

/** `outside-http.example (172.18.0.3), TCP 8080`; `172.18.0.3, TCP 8078`. */
export const outsideText = (d: Pick<OutsideDestination, 'address' | 'names' | 'protocol' | 'port'>): string => callText(addressText(d.address, d.names), d.protocol, d.port);

/** `Kubescape saw the name outside-http.example for this address on TCP 8080`, for a destination with no name of its own; null otherwise. */
export function nameOnOtherPortText(d: OutsideDestination, outside: readonly OutsideDestination[]): string | null {
  // The same address with a name, on the first other port.
  const other = d.names.length ? undefined : outside.find((o) => o.address === d.address && o.names.length > 0 && (o.protocol !== d.protocol || o.port !== d.port));
  return other ? `${sawTheNameText(other.names[0] ?? '')} on ${other.protocol} ${other.port}` : null;
}

// The judge. The NetworkPolicy layer answers per protocol and port over the class pairs the Traffic view's verdict reads;
// the Istio layer answers per pair of workloads, as that verdict reads it, because netatlas does not compare the ports,
// methods or paths an Istio rule names with a call in 0.4.0.

/** What one layer of policy says about a call: whether a policy of it covers the call, refuses it, or cannot be evaluated. */
interface Layer {
  readonly covers: boolean;
  readonly refuses: boolean;
  readonly cannot: boolean;
}

/** A layer of a kind netatlas may not read, which the reader gives as no policy at all. */
const CANNOT: Layer = { covers: false, refuses: false, cannot: true };

/** The first mark that holds: either layer refusing, then either not evaluated, then either covering. */
const markOf = (layers: readonly Layer[]): ObservedMark =>
  layers.some((l) => l.refuses) ? 'refused' : layers.some((l) => l.cannot) ? 'not-evaluated' : layers.some((l) => l.covers) ? 'allowed' : 'uncovered';

/** A layer from the outcome for each class of the caller; `open` is a class no policy of the layer restricts. Refused only where every class is. */
const layerOf = (outcomes: readonly (Outcome | 'open')[]): Layer => ({
  covers: outcomes.some((o) => o !== 'open'),
  refuses: outcomes.length > 0 && outcomes.every((o) => o === 'blocked'),
  cannot: outcomes.some((o) => o === 'depends'),
});

/**
 * The network's policies on one call: refused where every class pair refuses its port for certain, and cannot be
 * evaluated where no pair lets it through for certain and some may.
 */
function netpolBetween(r: ClusterResources, e: NetworkEvaluator, from: string, to: string, protocol: Protocol, port: number): Layer {
  if (unreadNetworkPolicyKinds(r).length) return CANNOT;
  const pairs = classPairs(from, to, e).map(([ca, cb]) => e.pair(ca, cb));
  const covers = pairs.some((p) => p.covered);
  const sure = pairs.some((p) => admits(p.sure, port, protocol)), maybe = pairs.some((p) => admits(p.maybe, port, protocol));
  return { covers, refuses: covers && !sure && !maybe, cannot: !sure && maybe };
}

function istioBetween(r: ClusterResources, istio: IstioResult, from: string, to: string): Layer {
  if (forbidden(r, 'authorizationpolicies')) return CANNOT;
  const refuses = istio.denied.some((p) => p.from === from && p.to === to);
  const edges = istio.edges.filter((x) => x.from === from && x.to === to);
  // Kubescape does not say which address a call used, so a call whose ways in, through a waypoint and straight to the
  // pods, give different answers cannot be judged; where they agree, the answer holds whichever way it took. Elsewhere,
  // an edge whose rule names a method, path, host or port, or that depends on the request, lets in only some calls, and
  // netatlas does not say which; only a rule that lets in every request of the caller decides this call.
  const disagree = istio.waysDisagree.some((p) => p.from === from && p.to === to);
  const cannot = disagree || (!refuses && edges.length > 0 && !edges.some((x) => x.label === ANY_REQUEST && !x.depends));
  return { covers: enforcedPolicies(istio, to).length > 0, refuses, cannot };
}

/** As Outbound judges an address: the caller's egress rules for that address and port, and its Istio layer, which knows no host here. */
function towardAddress(r: ClusterResources, e: NetworkEvaluator, from: string, address: string, protocol: Protocol, port: number): Layer[] {
  const classes = e.classes.filter((c) => c.workloadId === from);
  const target = { addresses: [address], port: { number: port, protocol } };
  // netpolVerdict says `any` where no policy restricts the class's egress and where a rule with no peers admits the
  // port; only the second is a policy that covers the call.
  const netpolOutcome = (c: PodClass) => (e.addresses(c) === 'any' ? 'open' : netpolVerdict(c, e, target).outcome);
  const netpol = unreadNetworkPolicyKinds(r).length ? CANNOT : layerOf(classes.map(netpolOutcome));
  // An outbound mode that lets any domain out is no policy that covers the call; REGISTRY_ONLY's list is.
  const istio = layerOf(classes.map((c) => istioVerdict(istioLayer(c, r), null, c.namespace).outcome).map((o) => (o === 'any' ? 'open' : o)));
  return [netpol, istio];
}

/**
 * One call Kubescape saw, judged against the policies now: `refused` when either layer refuses it; else `not-evaluated`
 * when a layer cannot be evaluated; else `allowed` when a layer covers it; else `uncovered`. The line on the map and the
 * panel name the marks in this order (docs/connections.md, "Its four looks"), so a call never reads better than its
 * worst layer.
 */
export function judgeObserved(r: ClusterResources, e: NetworkEvaluator, istio: IstioResult, call: { from: string; to: string | { address: string }; protocol: string; port: number }): ObservedMark {
  const { from, to, protocol, port } = call;
  // A NetworkPolicy's port names TCP, UDP or SCTP only, so a call on another protocol cannot be compared with one.
  if (!isProtocol(protocol)) return 'not-evaluated';
  return markOf(typeof to === 'string' ? [netpolBetween(r, e, from, to, protocol, port), istioBetween(r, istio, from, to)] : towardAddress(r, e, from, to.address, protocol, port));
}

// The records.

const SIDECAR = 'istio-proxy';
/** Whether a container's record counts in the state: its own containers' and the sidecar's, never istio-init's or istio-validation's. */
export const countsInState = (container: string): boolean => container === SIDECAR || !ISTIO_CONTAINERS.has(container);
/** IPv4's loopback block: an address in it, such as Istio's inbound source 127.0.0.6, is the pod itself, never another workload. */
const LOOPBACK = { cidr: '127.0.0.0/8' };
/** The label a ReplicaSet gives its pods, which Kubescape copies into its profiles as kubescape.io/instance-template-hash. */
const POD_TEMPLATE_HASH = 'pod-template-hash';
/** Kubescape's statuses of a profile it still learns: `ready` means learning (helpers/keys.go). */
export const LEARNING: ReadonlySet<string> = new Set(['initializing', 'ready']);
export const COMPLETED = 'completed';
const TOO_LARGE = 'too-large';
const SIDES = ['egress', 'ingress'] as const;
type Side = (typeof SIDES)[number];

/** What the model reads of one workload: its node on the map and its pods. */
interface Workload {
  readonly node: WorkloadNode;
  readonly pods: readonly PodInfo[];
}

/** The cluster's namespaces and workloads, among which the peers of a record are found. */
interface Index {
  readonly namespaces: readonly string[];
  readonly nsLabels: ReadonlyMap<string, Labels>;
  readonly workloads: ReadonlyMap<string, Workload>;
  readonly pods: readonly PodInfo[];
}

/**
 * A workload's current profiles by container, the reason each of its containers' unreadable records gives, its profiles
 * of an earlier version, how many of its earlier version's records netatlas could not read, and every unreadable
 * record its panel names, so the ones no workload names are counted apart.
 */
interface Records {
  readonly current: ReadonlyMap<string, readonly ProfileRecord[]>;
  readonly unreadable: ReadonlyMap<string, string>;
  readonly earlier: readonly ProfileRecord[];
  readonly earlierUnreadable: number;
  readonly named: ReadonlySet<Unreadable>;
}

/**
 * The workload's records. A profile is current when its container runs and its template hash is a running pod's: during
 * a rollout both versions run and both count. A workload whose pods carry no ReplicaSet hash (a StatefulSet, a Job, a
 * bare pod) cannot be told apart by version, so every profile of it counts. A record joins only when it lives in the
 * workload's namespace, as findings join theirs. An unreadable record is sorted the same way by the template hash its
 * labels name, so one of an earlier version says nothing of the running one.
 */
function recordsOf(w: Workload, data: ConnectionsData): Records {
  const about = (r: { readonly subject: ProfileRecord['subject'] | null; readonly record: ProfileRecord['record'] | null }) =>
    r.subject !== null && r.record?.namespace === r.subject.namespace && isAbout(r.subject, w.node);
  const running = new Set(w.pods.flatMap((p) => p.containers));
  const hashes = new Set(w.pods.flatMap((p) => p.labels[POD_TEMPLATE_HASH] ?? []));
  const isCurrent = (container: string, templateHash: string | null) => running.has(container) && (templateHash === null || hashes.size === 0 || hashes.has(templateHash));
  const current = new Map<string, ProfileRecord[]>();
  const earlier: ProfileRecord[] = [];
  for (const p of data.profiles.filter(about)) {
    if (isCurrent(p.container, p.templateHash)) current.set(p.container, [...(current.get(p.container) ?? []), p]);
    else earlier.push(p);
  }
  const unreadable = new Map<string, string>();
  const named = new Set<Unreadable>();
  let earlierUnreadable = 0;
  for (const u of data.unreadable) {
    if (u.container === null || !about(u)) continue;
    named.add(u);
    if (!isCurrent(u.container, u.templateHash ?? null)) earlierUnreadable += 1;
    else if (!unreadable.has(u.container)) unreadable.set(u.container, u.reason);
  }
  return { current, unreadable, earlier, earlierUnreadable, named };
}

/** Its own app and init containers, and whether its pods run Istio's sidecar, as a native sidecar (an init container) or not. */
function containersOf(pods: readonly PodInfo[]): { readonly app: readonly string[]; readonly init: readonly string[]; readonly sidecar: boolean } {
  const app = new Set<string>(), init = new Set<string>();
  for (const p of pods) for (const c of p.containers) if (!ISTIO_CONTAINERS.has(c)) (p.initContainers.includes(c) ? init : app).add(c);
  return { app: [...app], init: [...init], sidecar: pods.some((p) => p.containers.includes(SIDECAR)) };
}

const UNIT_MS: Readonly<Record<string, number>> = { h: 3_600_000, m: 60_000, s: 1000, ms: 1, us: 1e-3, 'µs': 1e-3, ns: 1e-6 };
const DURATION_PART = /(\d+(?:\.\d*)?|\.\d+)(h|ms|m|s|us|µs|ns)/g;

/** A learning period as Kubescape's label writes it, a Go duration (`5m`, `24h`, `1h30m`), in milliseconds; null for other text. */
function durationMs(text: string): number | null {
  const parts = [...text.matchAll(DURATION_PART)];
  if (!parts.length || parts.map((p) => p[0]).join('') !== text) return null;
  return parts.reduce((ms, [, n, unit]) => ms + Number(n) * (UNIT_MS[unit ?? ''] ?? Number.NaN), 0);
}

/** The last time a Date holds, in milliseconds; toISOString throws past it. */
const LAST_TIME = 8.64e15;

/**
 * When the last of these learning records ends: its creation plus its learning period. A record whose period cannot be
 * read is said to end at its start, since netatlas does not guess a period. The period comes from a label anyone may
 * write on a pod (kubescape.io/max-sniffing-time), so one too long for a Date ends at the last time a Date holds.
 */
export function learnsUntil(learning: readonly ProfileRecord[]): string {
  const end = (p: ProfileRecord) => Math.min(new Date(p.created).getTime() + (durationMs(p.learningPeriod ?? '') ?? 0), LAST_TIME);
  return new Date(Math.max(...learning.map(end))).toISOString();
}

/** The longest learning period of the records, as written, so the window the panel names is never shorter than any container's. */
export function windowOf(profiles: readonly ProfileRecord[]): string {
  const periods = [...new Set(profiles.flatMap((p) => p.learningPeriod ?? []))];
  return periods.sort((a, b) => (durationMs(b) ?? -1) - (durationMs(a) ?? -1))[0] ?? '';
}

/**
 * The state of a workload's record. Its own containers count, and so does istio-proxy, which holds a meshed workload's
 * calls; istio-init and istio-validation never do. An app container with
 * no record makes it not recorded, while an init container or the sidecar with none counts as recorded late: Kubescape
 * profiles the containers running when its agent starts, so an init container that finished before can never get one.
 * During a rollout an app container needs a record of each running version: what a new version calls is in no record of
 * the old one.
 */
function stateOf(pods: readonly PodInfo[], rec: Records): Pick<ObservedWorkload, 'state' | 'window' | 'initWithoutRecord' | 'sidecarWithoutRecord'> {
  const own = containersOf(pods);
  const counted = [...own.app, ...own.init, ...(own.sidecar ? [SIDECAR] : [])];
  const profiles = (name: string) => rec.current.get(name) ?? [];
  const recorded = (name: string) => profiles(name).length > 0 || rec.unreadable.has(name);
  const versionWithout = (name: string) =>
    pods.some((p) => {
      const hash = p.labels[POD_TEMPLATE_HASH];
      return hash !== undefined && p.containers.includes(name) && !profiles(name).some((r) => r.templateHash === null || r.templateHash === hash);
    });
  const all = counted.flatMap(profiles);
  if (!counted.some(recorded)) return { state: { kind: 'no-record' }, window: '', initWithoutRecord: [], sidecarWithoutRecord: false };
  const notRecorded = counted.flatMap((name): NotRecorded[] => {
    const reason = rec.unreadable.get(name);
    if (reason !== undefined) return [{ container: name, word: null, unreadable: reason }];
    const app = own.app.includes(name);
    if (!profiles(name).length || (app && versionWithout(name))) return app ? [{ container: name, word: null }] : [];
    const ended = profiles(name).find((p) => !LEARNING.has(p.status) && p.status !== COMPLETED);
    return ended ? [{ container: name, word: ended.status }] : [];
  });
  const initWithoutRecord = own.init.filter((name) => !recorded(name));
  const sidecarWithoutRecord = own.sidecar && !recorded(SIDECAR);
  const learning = all.filter((p) => LEARNING.has(p.status));
  const state: RecordState = notRecorded.length
    ? { kind: 'not-recorded', containers: notRecorded }
    : learning.length
      ? { kind: 'still-learning', until: learnsUntil(learning) }
      : !initWithoutRecord.length && !sidecarWithoutRecord && all.every((p) => p.completion === 'complete')
        ? { kind: 'complete' }
        : { kind: 'started-late' };
  return { state, window: windowOf(all), initWithoutRecord, sidecarWithoutRecord };
}

/**
 * The words of a record's state, for a workload's row under `Suggested by Kubescape` and for each of Istio's containers
 * in the panel.
 */
const STATE_WORDS = { 'still-learning': STILL_LEARNING, 'started-late': 'started late', complete: 'complete', 'not-recorded': 'not recorded' } as const;

/** A workload's record in a word, as the Policies view lists it; null with no record, which has no row there. */
export const recordStateWord = (state: RecordState): string | null => (state.kind === 'no-record' ? null : STATE_WORDS[state.kind]);

/** One Istio container's record in a word: Kubescape's own when the record ended otherwise than completed. */
function containerState(profiles: readonly ProfileRecord[], unreadable: boolean): string {
  if (unreadable) return 'cannot read';
  if (!profiles.length) return STATE_WORDS['not-recorded'];
  if (profiles.some((p) => LEARNING.has(p.status))) return STATE_WORDS['still-learning'];
  const ended = profiles.find((p) => p.status !== COMPLETED);
  if (ended) return ended.status;
  return profiles.every((p) => p.completion === 'complete') ? STATE_WORDS.complete : STATE_WORDS['started-late'];
}

// The peers of a record.

/** A peer of one entry: a loopback address, an address outside the cluster with the names Kubescape saw for it, or the running workloads its selectors match. */
type Peer =
  | { readonly kind: 'loopback'; readonly address: string }
  | { readonly kind: 'address'; readonly address: string; readonly names: readonly string[] }
  | { readonly kind: 'workloads'; readonly ids: readonly string[] };

/** Each name once, compared as names are, in the order of their keys. */
export function uniqueNames(names: readonly string[]): string[] {
  const byKey = new Map<string, string>();
  for (const name of names) if (!byKey.has(nameKey(name))) byKey.set(nameKey(name), name);
  return [...byKey.values()].sort((a, b) => compareText(nameKey(a), nameKey(b)));
}

/** The namespaces a namespaceSelector selects; none is the record's own namespace. */
const namespacesOf = (x: Index, sel: LabelSelector | null, own: string): string[] =>
  // Kubernetes gives every namespace its name as a label, which a role that may not read namespaces still knows.
  sel === null ? [own] : x.namespaces.filter((ns) => matchesSelector(sel, { ...x.nsLabels.get(ns), [NAMESPACE_NAME]: ns }));

function peerOf(x: Index, n: Neighbour, own: string): Peer | null {
  if (n.ipAddress !== null && blockAdmits(LOOPBACK, n.ipAddress)) return { kind: 'loopback', address: n.ipAddress };
  if (n.type === 'internal') {
    const namespaces = new Set(namespacesOf(x, n.namespaceSelector, own));
    const ids = x.pods.filter((p) => namespaces.has(p.namespace) && matchesSelector(n.podSelector ?? {}, p.labels)).map(workloadIdOf);
    return { kind: 'workloads', ids: [...new Set(ids)].sort(compareText) };
  }
  // A destination outside is an address; an entry without one names none.
  return n.ipAddress === null ? null : { kind: 'address', address: n.ipAddress, names: uniqueNames([...(n.dns === null ? [] : [n.dns]), ...n.dnsNames]) };
}

const labelsText = (sel: LabelSelector): string =>
  [...Object.entries(sel.matchLabels ?? {}).map(([k, v]) => `${k}=${v}`), ...(sel.matchExpressions ?? []).map((m) => [m.key, m.operator, ...(m.values ?? [])].join(' '))].join(', ');

/** `pods labelled app=server in traffic`: what an entry's selectors name. */
function podsText(x: Index, n: Neighbour, own: string): string {
  const labels = labelsText(n.podSelector ?? {});
  const namespaces = namespacesOf(x, n.namespaceSelector, own);
  const where = namespaces.length ? joinNames(namespaces) : `namespaces labelled ${labelsText(n.namespaceSelector ?? {})}`;
  return `${labels ? `pods labelled ${labels}` : 'any pod'} in ${where}`;
}

const isDns = (x: Index, id: string) => x.workloads.get(id)?.pods.some((p) => isKubeDns(p.labels)) ?? false;

/** `traffic / server`. */
function nameOf(x: Index, id: string): string {
  const w = x.workloads.get(id)?.node;
  return w ? workloadText(w.namespace, w.name) : id;
}

/** A workload as the panel names a peer: by its name, or `Kubernetes DNS`. */
const peerText = (x: Index, id: string): string => (isDns(x, id) ? KUBE_DNS_TEXT : nameOf(x, id));

/** The panel's order for a peer of a workload of namespace `ns`: its own namespace, the others, then Kubernetes DNS; outside addresses are 2. */
const groupOf = (x: Index, ns: string, peer: string): number => (isDns(x, peer) ? 3 : x.workloads.get(peer)?.node.namespace === ns ? 0 : 1);
const OUTSIDE_GROUP = 2;

/** The sentence for a selector that matches several running workloads or none; undefined for one. */
function selectorSentence(x: Index, n: Neighbour, own: string, ids: readonly string[]): string | undefined {
  if (ids.length === 0) return `${podsText(x, n, own)}: no running workload has these labels`;
  return ids.length > 1 ? `${ids.length} running workloads have these labels, ${joinNames(ids.map((id) => nameOf(x, id)))}` : undefined;
}

/**
 * Whether an entry of one container is left out of the workload's calls and listed in its Istio part, as the panel's
 * section Istio's containers shows them (docs/connections.md, "Istio's sidecar"):
 * istio-init's and istio-validation's entries, all of istio-proxy's calls in, and its calls out to its own pods, to
 * istiod for its configuration, or to a loopback address. A meshed caller's app containers hold only their name lookups,
 * and its istio-proxy the peers; a meshed callee's own container holds its callers.
 */
function isApart(x: Index, r: ClusterResources, self: string, container: string, side: Side, peer: Peer, protocol: string, port: number): boolean {
  if (container !== SIDECAR) return ISTIO_CONTAINERS.has(container);
  if (side === 'ingress' || peer.kind === 'loopback') return true;
  if (peer.kind !== 'workloads') return false;
  const istiod = (id: string) => x.workloads.get(id)?.pods.some((p) => servesIstiod(p, r)) ?? false;
  return peer.ids.includes(self) || (peer.ids.length > 0 && protocol === ISTIOD_XDS.protocol && port === ISTIOD_XDS.port && peer.ids.every(istiod));
}

// What the records add up to.

/** A call between two workloads, with how many workloads the selector of each end's record matched. */
interface Call {
  readonly from: string;
  readonly to: string;
  readonly protocol: string;
  readonly port: number;
  oneOfCallees: number;
  oneOfCallers: number;
}

/** A call from a workload to an address outside the cluster, or into it from one. */
interface AddressCall {
  readonly workload: string;
  readonly address: string;
  readonly protocol: string;
  readonly port: number;
  names: readonly string[];
}

interface Seen {
  readonly calls: Map<string, Call>;
  readonly out: Map<string, AddressCall>;
  readonly in: Map<string, AddressCall>;
  /** Each workload's Istio part, by container. */
  readonly apart: Map<string, Map<string, DetailLine[]>>;
  readonly selectors: Map<string, Set<string>>;
  /** The workloads whose record names a peer by labels no running workload has, which may be a call of a policy's line. */
  readonly unmatched: Set<string>;
}

const keyOf = (...parts: readonly (string | number)[]) => JSON.stringify(parts);
const portText = (protocol: string, port: number) => `${protocol} ${port}`;

function addCall(seen: Seen, from: string, to: string, protocol: string, port: number, side: Side, matched: number) {
  const k = keyOf(from, to, protocol, port);
  const call = seen.calls.get(k) ?? { from, to, protocol, port, oneOfCallees: 1, oneOfCallers: 1 };
  if (side === 'egress') call.oneOfCallees = Math.max(call.oneOfCallees, matched);
  else call.oneOfCallers = Math.max(call.oneOfCallers, matched);
  seen.calls.set(k, call);
}

function addAddress(into: Map<string, AddressCall>, workload: string, address: string, protocol: string, port: number, names: readonly string[]) {
  const k = keyOf(workload, address, protocol, port), had = into.get(k);
  into.set(k, { workload, address, protocol, port, names: uniqueNames([...(had?.names ?? []), ...names]) });
}

/** How the Istio part names an entry's peers: its workloads, what its selectors name when they match none, or its address. */
function apartPeers(x: Index, n: Neighbour, own: string, peer: Peer): string[] {
  if (peer.kind !== 'workloads') return [addressText(peer.address, peer.kind === 'address' ? peer.names : [])];
  return peer.ids.length ? peer.ids.map((id) => peerText(x, id)) : [podsText(x, n, own)];
}

function addApart(seen: Seen, self: string, container: string, lines: readonly DetailLine[]) {
  const byContainer = seen.apart.get(self) ?? new Map<string, DetailLine[]>();
  byContainer.set(container, [...(byContainer.get(container) ?? []), ...lines]);
  seen.apart.set(self, byContainer);
}

/** What one entry of one record adds: calls and a sentence about its selector, an address called, or lines of the Istio part. */
function addEntry(seen: Seen, x: Index, r: ClusterResources, w: Workload, container: string, side: Side, n: Neighbour) {
  const self = w.node.id, own = w.node.namespace, peer = peerOf(x, n, own);
  if (!peer) return;
  for (const { protocol, port } of n.ports) {
    if (isApart(x, r, self, container, side, peer, protocol, port)) {
      const note = side === 'egress' ? `${container} called it` : `called ${container}`;
      addApart(seen, self, container, apartPeers(x, n, own, peer).map((p) => lineOf(p, portText(protocol, port), 'observed', [note])));
    } else if (peer.kind === 'address') addAddress(side === 'egress' ? seen.out : seen.in, self, peer.address, protocol, port, peer.names);
    else if (peer.kind === 'workloads') {
      for (const id of peer.ids) addCall(seen, side === 'egress' ? self : id, side === 'egress' ? id : self, protocol, port, side, peer.ids.length);
      if (!peer.ids.length) seen.unmatched.add(self);
      const sentence = selectorSentence(x, n, own, peer.ids);
      if (sentence) seen.selectors.set(self, (seen.selectors.get(self) ?? new Set<string>()).add(sentence));
    }
  }
}

/** A panel line before it is sorted: its group (own namespace, other namespaces, outside, Kubernetes DNS last), then by text and port. */
interface Listed {
  readonly group: number;
  readonly by: string;
  readonly protocol: string;
  readonly port: number;
  readonly line: DetailLine;
}

/** The lines in order, each once. */
function listed(items: readonly Listed[]): DetailLine[] {
  const sorted = items.toSorted((a, b) => a.group - b.group || compareText(a.by, b.by) || compareText(a.protocol, b.protocol) || a.port - b.port);
  return [...new Map(sorted.map((i) => [JSON.stringify(i.line), i.line])).values()];
}

const lineOf = (peer: string, label: string, kind: DetailLine['kind'], notes: readonly (string | null | undefined)[]): DetailLine => {
  const note = notes.filter((n): n is string => !!n).join('; ');
  return { peer, label, kind, ...(note ? { note } : {}) };
};

/** A workload with its records and what they add up to. */
interface Recorded extends Workload {
  readonly rec: Records;
  readonly parts: Pick<ObservedWorkload, 'state' | 'window' | 'initWithoutRecord' | 'sidecarWithoutRecord'>;
}

type Judged<T> = T & { readonly mark: ObservedMark };

/** What the lines and the panels of one model are worked out from. */
interface Model {
  readonly x: Index;
  readonly g: ClusterGraph;
  readonly e: NetworkEvaluator;
  readonly visible: (id: string) => boolean;
  readonly calls: readonly Judged<Call>[];
  readonly out: readonly Judged<AddressCall>[];
  readonly seen: Seen;
  readonly outside: readonly OutsideDestination[];
}

function indexOf(r: ClusterResources, g: ClusterGraph): Index {
  const podsOf = Map.groupBy(r.pods, workloadIdOf);
  return {
    namespaces: [...new Set([...r.namespaces.map((n) => n.name), ...r.pods.map((p) => p.namespace)])],
    nsLabels: new Map(r.namespaces.map((n) => [n.name, n.labels])),
    workloads: new Map(g.namespaces.flatMap((n) => n.workloads).map((node) => [node.id, { node, pods: podsOf.get(node.id) ?? [] }])),
    pods: r.pods,
  };
}

const byLine = (a: ObservedLine, b: ObservedLine) => compareText(a.from, b.from) || compareText(a.to, b.to) || compareText(a.protocol, b.protocol) || a.port - b.port;

/** The marks of the calls an address line stands for, worst first: one line per caller and port joins several addresses. */
const WORST_FIRST: readonly ObservedMark[] = ['refused', 'not-evaluated', 'uncovered', 'allowed'];

/** The lines between the ends the map shows: one per call between two workloads, and one per caller and port to the Internet node. */
function linesOf(m: Model): ObservedLine[] {
  // A workload's replicas calling each other draw no line: the map draws none from a box to itself.
  const between = m.calls
    .filter((c) => c.from !== c.to && m.visible(c.from) && m.visible(c.to))
    .map((c): ObservedLine => ({ from: c.from, to: c.to, protocol: c.protocol, port: c.port, mark: c.mark, oneOf: Math.max(c.oneOfCallees, c.oneOfCallers) }));
  const byPort = Map.groupBy(
    m.out.filter((c) => m.visible(c.workload)),
    (c) => keyOf(c.workload, c.protocol, c.port),
  );
  const outward = [...byPort.values()].flatMap(([first, ...rest]): ObservedLine[] => {
    const marks = [first, ...rest].flatMap((c) => c?.mark ?? []);
    return first ? [{ from: first.workload, to: OUTSIDE, protocol: first.protocol, port: first.port, mark: WORST_FIRST.find((mark) => marks.includes(mark)) ?? 'allowed', oneOf: 1 }] : [];
  });
  return [...between, ...outward].sort(byLine);
}

/** Each address and port called, with every name Kubescape saw for it there and its callers, by address, then protocol and port. */
function destinationsOf(out: readonly AddressCall[], learning: ReadonlySet<string>): OutsideDestination[] {
  return [...Map.groupBy(out, (c) => keyOf(c.address, c.protocol, c.port)).values()]
    .flatMap((all): OutsideDestination[] => {
      const [first] = all;
      if (!first) return [];
      const callers = [...new Set(all.map((c) => c.workload))].sort(compareText).map((id) => ({ id, learning: learning.has(id) }));
      return [{ address: first.address, protocol: first.protocol, port: first.port, names: uniqueNames(all.flatMap((c) => c.names)), callers }];
    })
    .sort((a, b) => compareText(a.address, b.address) || compareText(a.protocol, b.protocol) || a.port - b.port);
}

/** Who called the workload, what it called, and the addresses outside that called it, as the panel lists them. */
function panelOf(m: Model, w: Workload): Pick<ObservedWorkload, 'itCalled' | 'calledIt' | 'calledFromOutside'> {
  const { id, namespace } = w.node;
  const callLine = (peer: string, c: Judged<Call>, oneOf: number): Listed => ({
    group: groupOf(m.x, namespace, peer),
    by: peerText(m.x, peer),
    protocol: c.protocol,
    port: c.port,
    line: lineOf(peerText(m.x, peer), portText(c.protocol, c.port), 'observed', [
      OBSERVED_WORDS[c.mark],
      oneOf > 1 ? oneOfWorkloads(oneOf) : null,
      m.visible(peer) ? null : HIDDEN,
    ]),
  });
  const addressLine = (c: AddressCall, notes: readonly (string | null | undefined)[]): Listed => ({
    group: OUTSIDE_GROUP,
    by: c.address,
    protocol: c.protocol,
    port: c.port,
    line: lineOf(addressText(c.address, c.names), portText(c.protocol, c.port), 'observed', notes),
  });
  const otherPortName = (c: AddressCall) => {
    const d = m.outside.find((o) => o.address === c.address && o.protocol === c.protocol && o.port === c.port);
    return d ? nameOnOtherPortText(d, m.outside) : null;
  };
  return {
    itCalled: listed([
      ...m.calls.filter((c) => c.from === id).map((c) => callLine(c.to, c, c.oneOfCallees)),
      ...m.out.filter((c) => c.workload === id).map((c) => addressLine(c, [OBSERVED_WORDS[c.mark], otherPortName(c)])),
    ]),
    calledIt: listed(m.calls.filter((c) => c.to === id).map((c) => callLine(c.from, c, c.oneOfCallers))),
    calledFromOutside: listed([...m.seen.in.values()].filter((c) => c.workload === id).map((c) => addressLine(c, []))),
  };
}

/** The workload's calls as the judge reads them, sorted by their words, so two reads of the same records give the same list. */
function seenCallsOf(m: Model, id: string): SeenCall[] {
  const between = m.calls
    .filter((c) => c.from === id || c.to === id)
    .map((c): SeenCall => {
      const made = c.from === id;
      const words = callText(peerText(m.x, made ? c.to : c.from), c.protocol, c.port);
      return { from: c.from, to: c.to, protocol: c.protocol, port: c.port, text: made ? words : `from ${words}` };
    });
  const out = m.out.filter((c) => c.workload === id).map((c): SeenCall => ({ from: id, to: { address: c.address }, protocol: c.protocol, port: c.port, text: outsideText(c) }));
  const fromOutside = [...m.seen.in.values()]
    .filter((c) => c.workload === id)
    .map((c): SeenCall => ({ from: { address: c.address }, to: id, protocol: c.protocol, port: c.port, text: `from ${outsideText(c)}` }));
  return [...between, ...out, ...fromOutside].sort((a, b) => compareText(a.text, b.text));
}

/**
 * The calls a policy names that the record does not hold, for a workload Kubescape watched from the start, on the side its
 * own policies restrict: the callers its ingress policies or ALLOW AuthorizationPolicies let in, and the workloads its
 * egress policies let it reach. A NetworkPolicy's or Cilium policy's line counts as seen when a call on one of its ports
 * was; an Istio line, which names no port netatlas compares, when any call between the two was. None where the record names a peer by labels
 * no running workload has: that peer may be the caller of a line, whose labels changed since, so its absence proves nothing.
 */
function allowedNotSeenOf(m: Model, w: Workload, state: RecordState): DetailLine[] | null {
  if (state.kind !== 'complete' || m.seen.unmatched.has(w.node.id)) return null;
  const { id, namespace, restrictedBy } = w.node;
  const intoIt = (edge: GraphEdge) => edge.to === id && (edge.kind === 'istio' ? edge.via.length > 0 : restrictedBy.ingress.length > 0);
  const outOfIt = (edge: GraphEdge) => edge.from === id && isNetworkLine(edge.kind) && restrictedBy.egress.length > 0;
  const isSeen = (edge: GraphEdge) => {
    const between = m.calls.filter((c) => c.from === edge.from && c.to === edge.to);
    if (edge.kind === 'istio') return between.length > 0;
    const ports = classPairs(edge.from, edge.to, m.e).reduce((p, [ca, cb]) => union(p, m.e.between(ca, cb)), NONE);
    return between.some((c) => admits(ports, c.port, c.protocol));
  };
  // A line netatlas cannot tell names no call the policies allow for certain, so its absence from the record says nothing.
  const named = m.g.edges.filter(
    (edge) => edge.cannotTell === undefined && edge.from !== OUTSIDE && edge.to !== OUTSIDE && edge.from !== edge.to && (intoIt(edge) || outOfIt(edge)) && !isSeen(edge),
  );
  return listed(
    named.map((edge): Listed => {
      const peer = edge.to === id ? edge.from : edge.to;
      return { group: groupOf(m.x, namespace, peer), by: peerText(m.x, peer), protocol: edge.label, port: 0, line: lineOf(peerText(m.x, peer), edge.label, edge.kind, [m.visible(peer) ? null : HIDDEN]) };
    }),
  );
}

const byPeer = (a: DetailLine, b: DetailLine) => compareText(a.peer, b.peer) || compareText(a.label, b.label) || compareText(a.note ?? '', b.note ?? '');

/** Each of Istio's containers with a record, and the sidecar when it has none, with its state and its own traffic. */
function istioPartOf(m: Model, w: Recorded): ObservedWorkload['istio'] {
  const named = [...w.rec.current.keys(), ...w.rec.unreadable.keys(), ...(w.parts.sidecarWithoutRecord ? [SIDECAR] : [])];
  return [...new Set(named)]
    .filter((c) => ISTIO_CONTAINERS.has(c))
    .sort(compareText)
    .map((container) => ({
      container,
      state: containerState(w.rec.current.get(container) ?? [], w.rec.unreadable.has(container)),
      calls: [...new Map((m.seen.apart.get(w.node.id)?.get(container) ?? []).toSorted(byPeer).map((l) => [JSON.stringify(l), l])).values()],
    }));
}

/** Each workload's containers still learning, by the workload's id. */
export type Learning = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * The containers whose current profile still learns and was watched from the container's start: kubevuln gives loaded
 * counts only for a profile whose completion is complete, so these are the only containers without them that may still
 * get them. With no connections read, none is known to be learning.
 */
export function learningContainers(r: ClusterResources, g: ClusterGraph, data: ConnectionsData | undefined): Learning {
  if (!data) return new Map();
  return new Map(
    [...indexOf(r, g).workloads.values()].flatMap((w): [string, ReadonlySet<string>][] => {
      const learning = [...recordsOf(w, data).current].filter(([, profiles]) => profiles.some((p) => LEARNING.has(p.status) && p.completion === 'complete')).map(([c]) => c);
      return learning.length ? [[w.node.id, new Set(learning)]] : [];
    }),
  );
}

/**
 * Each container the workload's pods run, once, in the pods' order, with its current profiles and the reason the poll
 * gave for a profile of it that netatlas could not read. istio-init and istio-validation only set the pod up and are left
 * out, as the state leaves them out. With `data` undefined (the connections not read) no container has a profile or a
 * reason, so a page says the source's state rather than the container's.
 */
export function containerRecords(
  r: ClusterResources,
  g: ClusterGraph,
  data: ConnectionsData | undefined,
  id: string,
): readonly { readonly container: string; readonly profiles: readonly ProfileRecord[]; readonly unreadable: string | null }[] {
  const w = indexOf(r, g).workloads.get(id);
  if (!w) return [];
  const rec = data ? recordsOf(w, data) : null;
  return [...new Set(w.pods.flatMap((p) => p.containers))]
    .filter(countsInState)
    .map((container) => ({ container, profiles: rec?.current.get(container) ?? [], unreadable: rec?.unreadable.get(container) ?? null }));
}

/**
 * Every profile about the workload: `current`, every running container's, which the suggestion's rules are judged by
 * (suggestion.ts), and `earlier`, an earlier version's. Storage builds the suggested NetworkPolicy from both when it is
 * asked for, so together they say when a kept suggestion is stale.
 */
export function workloadProfiles(
  r: ClusterResources,
  g: ClusterGraph,
  data: ConnectionsData,
  id: string,
): { readonly current: readonly ProfileRecord[]; readonly earlier: readonly ProfileRecord[] } {
  const w = indexOf(r, g).workloads.get(id);
  if (!w) return { current: [], earlier: [] };
  const rec = recordsOf(w, data);
  return { current: [...rec.current.values()].flat(), earlier: rec.earlier };
}

/**
 * The connections Kubescape saw in one cluster, as `g` draws it with the namespaces in `hidden` not shown: the lines, each
 * workload of the graph with its record, and the addresses outside the cluster workloads called. A call is drawn once
 * per caller, callee, protocol and port, whichever end's record holds it, since one end's record may have started late
 * and the other's not. Only current records count: one of an earlier version lists no call.
 */
export function observedModel(
  r: ClusterResources,
  g: ClusterGraph,
  data: ConnectionsData,
  hidden: ReadonlySet<string>,
): {
  lines: readonly ObservedLine[];
  workloads: ReadonlyMap<string, ObservedWorkload>;
  outside: readonly OutsideDestination[];
  /** The line above the records for the unreadable ones no workload's panel names; null when there are none. */
  unshownUnreadable: string | null;
} {
  const x = indexOf(r, g), e = networkEvaluator(r), istio = evaluateAuthorizationPolicies(r);
  const seen: Seen = { calls: new Map(), out: new Map(), in: new Map(), apart: new Map(), selectors: new Map(), unmatched: new Set() };
  const recorded = [...x.workloads.values()].map((w): Recorded => {
    const rec = recordsOf(w, data);
    return { ...w, rec, parts: stateOf(w.pods, rec) };
  });
  for (const w of recorded) for (const [container, profiles] of w.rec.current) for (const p of profiles) for (const side of SIDES) for (const n of p[side]) addEntry(seen, x, r, w, container, side, n);
  const learning = new Set(recorded.filter((w) => w.parts.state.kind === 'still-learning').map((w) => w.node.id));
  const out = [...seen.out.values()].map((c) => ({ ...c, mark: judgeObserved(r, e, istio, { from: c.workload, to: { address: c.address }, protocol: c.protocol, port: c.port }) }));
  const m: Model = {
    x,
    g,
    e,
    visible: (id) => id === OUTSIDE || !hidden.has(x.workloads.get(id)?.node.namespace ?? ''),
    calls: [...seen.calls.values()].map((c) => ({ ...c, mark: judgeObserved(r, e, istio, c) })),
    out,
    seen,
    outside: destinationsOf(out, learning),
  };
  const workloads = new Map(
    recorded.map((w): [string, ObservedWorkload] => [
      w.node.id,
      {
        id: w.node.id,
        ...w.parts,
        ...panelOf(m, w),
        selectors: [...(seen.selectors.get(w.node.id) ?? [])].sort(compareText),
        allowedNotSeen: allowedNotSeenOf(m, w, w.parts.state),
        allowedNotSeenNote: w.parts.state.kind === 'complete' && seen.unmatched.has(w.node.id) ? ALLOWED_NOT_SEEN_UNMATCHED : null,
        istio: istioPartOf(m, w),
        earlierRecords: w.rec.earlier.length + w.rec.earlierUnreadable,
        offered: w.parts.state.kind === 'complete' || w.parts.state.kind === 'started-late',
        calls: seenCallsOf(m, w.node.id),
      },
    ]),
  );
  const named = new Set(recorded.flatMap((w) => [...w.rec.named]));
  return { lines: linesOf(m), workloads, outside: m.outside, unshownUnreadable: unshownText(data.unreadable.filter((u) => !named.has(u)).length) };
}
