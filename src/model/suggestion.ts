// The NetworkPolicy Kubescape suggests for one workload, as its page reviews it: the policy as Kubescape wrote it under
// its own name, the names Kubescape saw for its addresses, the rules only an earlier version of the workload explains,
// and whether netatlas offers it for review, with why. Storage builds the suggestion from the workload's profiles when
// it is asked, an earlier version's among them, so the rules are matched against the profiles of the version that runs.
import { groupsOf, ruleOfRow, type Draft, type Side } from '@/editor/draft';
import { blockAdmits } from './cidr';
import { compareText } from './classes';
import { NOT_ANSWERING } from './connections-note';
import { field, isRecord, text } from './is-record';
import { isFailure, readEnvelope, unreadable, type RecordRead } from './kubescape';
import { countsInState, NO_RECORD, notRecordedSentence, type ObservedWorkload } from './observed';
import { sawTheNameText, UNTIL } from './observed-common';
import { admits, portsOfRule } from './ports';
import type { Neighbour, ProfileRecord } from './profiles';
import { matchesSelector } from './selectors';
import type { NetworkPolicyObject, NetworkPolicySpec, Peer, PolicyRule } from './types';

/** What a GeneratedNetworkPolicy holds that the page reads: the policy's spec, and the name Kubescape saw for each address. */
export interface GeneratedPolicy {
  readonly spec: NetworkPolicySpec;
  /** One entry per address its rules name, with the name Kubescape saw looked up for it, empty when it saw none. */
  readonly policyRef: readonly { readonly ipBlock: string; readonly dns: string }[];
}

/** A GET answers the suggestion whole, never emptied as a list would, so a read is the policy or why it cannot be read. */
export type GeneratedPolicyRead = Extract<RecordRead<GeneratedPolicy>, { readonly kind: 'read' | 'unreadable' }>;

/** What asking for a suggestion gives: the suggestion read, or why there is none to read. */
export type GeneratedRead = GeneratedPolicyRead | { readonly kind: 'missing' | 'forbidden' | 'failed' };

export interface Suggestion {
  /** Kubescape's policy under the name it gives it, with no label and no annotation, so what is created is what the page shows. */
  readonly policy: NetworkPolicyObject;
  /** The name Kubescape saw for each one-address block of the rules, by the block (`172.18.0.3/32`). */
  readonly names: ReadonlyMap<string, string>;
  /** The rules no current profile explains, by side and by their index there, as the editor numbers its rows. */
  readonly earlierOnly: readonly { readonly side: Side; readonly rule: number; readonly text: string }[];
  readonly offer: { readonly kind: 'offered'; readonly banners: readonly string[] } | { readonly kind: 'not-offered'; readonly reason: string };
}

/** The workload a suggestion is for, as its page's address names it. */
export interface SuggestedFor {
  readonly namespace: string;
  readonly kind: string;
  readonly name: string;
}

const NAMESPACE_NAME = 'kubernetes.io/metadata.name';

/** Each side as the policy, the editor and a profile name it. */
const SIDES = [
  { side: 'in', rules: 'ingress', peers: 'from', text: 'only an earlier version of this workload received these calls' },
  { side: 'out', rules: 'egress', peers: 'to', text: 'only an earlier version of this workload made these calls' },
] as const;

/** `deployment-client`: the name Kubescape gives the suggestion for a workload, and the name the policy is created under. */
export const suggestionName = (kind: string, name: string): string => `${kind.toLowerCase()}-${name}`;

/** `Kubescape saw the name outside-http.example for this address`, beside a rule's address block; null when Kubescape saw none for it. */
export function addressNameText(names: ReadonlyMap<string, string>, cidr: string): string | null {
  const name = names.get(cidr);
  return name === undefined ? null : sawTheNameText(name);
}

/** Under the box of the egress rules to addresses outside the cluster, once Kubescape named one of them. */
export const ADDRESSES_NOT_NAMES = 'A NetworkPolicy allows addresses, not names. If one of these names moves to another address, its rule no longer lets the calls out.';

/**
 * What the suggestion page writes in the editor's boxes, worked out again on every edit: beside each row, by its id, the
 * name Kubescape saw for its address and the flag of a rule only an earlier version explains (both keep their rule's
 * index, as row ids do); under a box, by `<side>:<group>`, the note on names.
 */
export function draftNotes(d: Draft, s: Pick<Suggestion, 'names' | 'earlierOnly'>): { rows: ReadonlyMap<string, readonly string[]>; groups: ReadonlyMap<string, string> } {
  const rows = new Map<string, readonly string[]>(), groups = new Map<string, string>();
  for (const side of ['in', 'out'] as const) {
    for (const g of groupsOf(d, side)) {
      for (const row of g.rows) {
        const name = row.block === undefined ? null : addressNameText(s.names, row.block);
        const notes = [...(name === null ? [] : [name]), ...s.earlierOnly.filter((e) => e.side === side && e.rule === ruleOfRow(row.id)).map((e) => e.text)];
        if (notes.length) rows.set(row.id, notes);
      }
      if (side === 'out' && g.group === 'outside' && g.rows.some((row) => row.block !== undefined && s.names.has(row.block))) groups.set(`${side}:${g.group}`, ADDRESSES_NOT_NAMES);
    }
  }
  return { rows, groups };
}

/**
 * The sentence under the page's title: what Kubescape built the policy from, over the record's window. A record begun
 * after its containers started was learned from when Kubescape started watching, not from their start. null for a
 * record that is not offered, whose page says why in its place.
 */
export function sourceSentence(w: Pick<ObservedWorkload, 'state' | 'window'>): string | null {
  const from = w.state.kind === 'complete' ? "each container's start" : w.state.kind === 'started-late' ? 'when it started watching each container' : null;
  return from === null
    ? null
    : `Kubescape built this from the connections it saw while it learned this workload: ${w.window} from ${from}. A call made less often than that, or first made after it, is not in it, and this policy would refuse it.`;
}

/**
 * The key a suggestion is kept by (DetailsReader.generatedPolicy): every profile storage builds it from, an earlier
 * version's too, as `<uid>/<resourceVersion>`, in the order of the profiles' names so the order they were listed in
 * changes nothing. The uid is there because a profile deleted and created again counts its writes from 1 again, and
 * commonly ends its learning at the resourceVersion it had before.
 */
export const suggestionKey = (profiles: { readonly current: readonly ProfileRecord[]; readonly earlier: readonly ProfileRecord[] }): string =>
  [...profiles.current, ...profiles.earlier]
    .toSorted((a, b) => compareText(a.record.name, b.record.name))
    .map((p) => `${p.uid}/${p.resourceVersion}`)
    .join(',');

/** A list the evaluator and the editor walk, where absent and null hold nothing, as Kubernetes reads them. */
const listOfObjects = (v: unknown): boolean => v === undefined || v === null || (Array.isArray(v) && v.every(isRecord));

/**
 * Why a spec cannot be read as a NetworkPolicy's, or null. Kubescape writes Kubernetes' own NetworkPolicy type, so the
 * fields checked are the lists the evaluator and the editor walk; what their entries hold is kept as written.
 */
function specProblem(spec: unknown): string | null {
  if (!isRecord(spec) || !isRecord(spec.podSelector)) return 'its spec.spec has no podSelector';
  const types = spec.policyTypes;
  if (types !== undefined && types !== null && !(Array.isArray(types) && types.every((t) => t === 'Ingress' || t === 'Egress'))) {
    return 'its spec.spec.policyTypes names a side other than Ingress and Egress';
  }
  for (const { rules, peers } of SIDES) {
    const list = spec[rules];
    if (!listOfObjects(list) || !(Array.isArray(list) ? list : []).every((rule) => listOfObjects(field(rule, peers)) && listOfObjects(field(rule, 'ports')))) {
      return `its spec.spec.${rules} is not a list of rules`;
    }
  }
  return null;
}

/** A GeneratedNetworkPolicy as a GET answers it, or why it cannot be read. One without policyRef names no address. */
export function readGeneratedPolicy(item: unknown): GeneratedPolicyRead {
  const e = readEnvelope(item);
  if (isFailure(e)) return e;
  const spec = field(e.spec, 'spec');
  const problem = specProblem(spec);
  if (problem) return unreadable(e.record, problem);
  const refs = field(item, 'policyRef') ?? [];
  if (!Array.isArray(refs)) return unreadable(e.record, 'its policyRef is not a list');
  const policyRef: { ipBlock: string; dns: string }[] = [];
  for (const [i, ref] of refs.entries()) {
    const ipBlock = text(field(ref, 'ipBlock')), dns = field(ref, 'dns');
    if (!ipBlock || typeof dns !== 'string') return unreadable(e.record, `its policyRef entry ${i + 1} has no ipBlock or dns`);
    policyRef.push({ ipBlock, dns });
  }
  return { kind: 'read', value: { spec: spec as NetworkPolicySpec, policyRef } };
}

/**
 * Whether a rule's peer admits the peer of a profile's entry, as Kubescape built the one from the other: an address block
 * the entry's address, or selectors the labels the entry names for the pod and its namespace. An entry that names no
 * namespace is of the profile's own, which is the policy's.
 */
function peerAdmits(p: Peer, n: Neighbour, namespace: string): boolean {
  if (p.ipBlock) return n.ipAddress !== null && blockAdmits(p.ipBlock, n.ipAddress);
  if (n.type !== 'internal') return false;
  const nsLabels = n.namespaceSelector?.matchLabels ?? { [NAMESPACE_NAME]: namespace };
  const inNamespace = p.namespaceSelector ? matchesSelector(p.namespaceSelector, nsLabels) : nsLabels[NAMESPACE_NAME] === namespace;
  return inNamespace && matchesSelector(p.podSelector ?? {}, n.podSelector?.matchLabels ?? {});
}

/** Whether a profile's entry is a call the rule lets through: a peer it admits, on a port it opens. Kubescape writes numbered ports, which need no pod to resolve on. */
function explains(rule: PolicyRule, peers: readonly Peer[], n: Neighbour, namespace: string): boolean {
  const peerOk = !peers.length || peers.some((p) => peerAdmits(p, n, namespace));
  const ports = portsOfRule(rule.ports, undefined);
  return peerOk && (!rule.ports?.length || n.ports.some((x) => admits(ports, x.port, x.protocol)));
}

/** The rules that no entry of the current profiles explains: storage built them from a profile of an earlier version. */
function earlierOnlyOf(spec: NetworkPolicySpec, current: readonly ProfileRecord[], namespace: string): Suggestion['earlierOnly'] {
  return SIDES.flatMap(({ side, rules, peers, text: words }) =>
    (spec[rules] ?? []).flatMap((rule, i) => (current.some((p) => p[rules].some((n) => explains(rule, rule[peers] ?? [], n, namespace))) ? [] : [{ side, rule: i, text: words }])),
  );
}

const STILL_LEARNING_REASON = `Kubescape is still learning this workload, until about ${UNTIL}. A policy made now would refuse every call it has not seen yet.`;

const NOT_RETURNED = 'Kubescape did not return a suggestion for this workload.';

const EARLIER_VERSION =
  'Kubescape built some rules from an earlier version of this workload, which its storage deletes within 6 hours. Remove them before you create the policy unless the running version still needs them.';

/** The kinds `kubectl rollout restart` takes. */
const RESTARTABLE: ReadonlySet<string> = new Set(['Deployment', 'DaemonSet', 'StatefulSet']);

/** How a person restarts the workload, `kubectl -n traffic rollout restart deployment/client`; null for a kind kubectl cannot restart. */
const restartCommand = (w: SuggestedFor): string | null => (RESTARTABLE.has(w.kind) ? `kubectl -n ${w.namespace} rollout restart ${w.kind.toLowerCase()}/${w.name}` : null);

/** The end both banners give of how to get a record from the start, with the command where kubectl has one. */
const restartAndReview = (command: string | null): string => `restart the workload${command === null ? '' : ` (${command})`} and review this again once Kubescape has learned it.`;

const startedLateBanner = (command: string | null): string =>
  `Kubescape started watching after these containers were already running. A connection opened before then and kept open is not in this policy, and this policy would refuse it when it reconnects. For a record from the start, ${restartAndReview(command)}`;

const initBanner = (container: string, command: string | null): string =>
  `Kubescape has no record of the init container ${container}, so this policy holds none of its calls and would refuse them the next time a pod starts. Add what it needs, or ${restartAndReview(command)}`;

const versionsApartBanner = (kind: string): string => `netatlas cannot tell an earlier version's records apart for a ${kind}: the rules may include calls of an earlier version.`;

/** Why a suggestion the GET did not give is not offered. */
function notReadReason(read: Exclude<GeneratedRead, { kind: 'read' }>): string {
  switch (read.kind) {
    case 'missing':
      return NOT_RETURNED;
    case 'forbidden':
      return 'netatlas may not read the policies Kubescape suggests here.';
    case 'failed':
      return NOT_ANSWERING;
    case 'unreadable':
      return `netatlas cannot read Kubescape's suggestion: ${read.reason}.`;
  }
}

/**
 * The banners above an offered policy: a record started late, each init container with no record, the rules only an
 * earlier version explains, then a kind whose versions cannot be told apart. A record is started late as a whole when
 * an init container has no record, but Kubescape watched the other containers from their start then, so the
 * started-late banner, which says it did not, comes only with a profile Kubescape began late or a sidecar with no
 * record. Only a Deployment's pods carry the ReplicaSet's hash that tells a version's profiles from another's
 * (observed.ts); a bare Pod has one version only.
 */
function bannersOf(w: ObservedWorkload, workload: SuggestedFor, current: readonly ProfileRecord[], earlierOnly: Suggestion['earlierOnly']): string[] {
  const command = restartCommand(workload);
  // `current` holds every running container's profiles, istio-init's among them, which the state does not count: only a
  // record started late gets the banner, and only from a profile the state counts.
  const startedLate = w.state.kind === 'started-late' && (w.sidecarWithoutRecord || current.some((p) => countsInState(p.container) && p.completion !== 'complete'));
  return [
    ...(startedLate ? [startedLateBanner(command)] : []),
    ...w.initWithoutRecord.map((container) => initBanner(container, command)),
    ...(earlierOnly.length ? [EARLIER_VERSION] : []),
    ...(workload.kind === 'Deployment' || workload.kind === 'Pod' ? [] : [versionsApartBanner(workload.kind)]),
  ];
}

/**
 * Whether the suggestion is offered, and why not: the record's state first, since a record still learning or missing
 * explains a GET with no suggestion too, then the GET.
 */
function offerOf(read: GeneratedRead, w: ObservedWorkload, workload: SuggestedFor, current: readonly ProfileRecord[], earlierOnly: Suggestion['earlierOnly']): Suggestion['offer'] {
  const notOffered = (reason: string) => ({ kind: 'not-offered', reason }) as const;
  switch (w.state.kind) {
    case 'still-learning':
      return notOffered(STILL_LEARNING_REASON);
    case 'not-recorded':
      return notOffered(w.state.containers.map(notRecordedSentence).join(' '));
    case 'no-record':
      return notOffered(NO_RECORD);
    case 'started-late':
    case 'complete':
      return read.kind === 'read' ? { kind: 'offered', banners: bannersOf(w, workload, current, earlierOnly) } : notOffered(notReadReason(read));
  }
}

/** The spec held when the GET gave no suggestion: the offer is then not offered, so the page has only its reason to show. */
const NO_SPEC: NetworkPolicySpec = { podSelector: {} };

/**
 * The suggestion `read` gave for `workload`, whose record `w` is and whose current profiles `current` are. The DNS rule
 * stays as Kubescape wrote it: netatlas adds no rule of its own.
 */
export function suggestionOf(read: GeneratedRead, w: ObservedWorkload, workload: SuggestedFor, current: readonly ProfileRecord[]): Suggestion {
  const value = read.kind === 'read' ? read.value : null;
  const spec = value?.spec ?? NO_SPEC;
  const earlierOnly = earlierOnlyOf(spec, current, workload.namespace);
  return {
    policy: { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: suggestionName(workload.kind, workload.name), namespace: workload.namespace }, spec },
    names: new Map((value?.policyRef ?? []).flatMap((ref) => (ref.dns ? [[ref.ipBlock, ref.dns] as const] : []))),
    earlierOnly,
    offer: offerOf(read, w, workload, current, earlierOnly),
  };
}
