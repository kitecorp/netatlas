// What creating a draft NetworkPolicy would change, as the suggestion page shows it before the create: the network
// evaluator is run on the cluster's policies as they are and with the draft added, and the two compared. Cilium enforces
// NetworkPolicies and its own policies together, so a Cilium deny beats the draft's allow and a side a Cilium policy
// restricts is not newly restricted by it. The draft is added, never put in place of a policy: a create of a name that
// exists is refused and changes nothing.
import { blockAdmits } from './cidr';
import { ciliumEnforced } from './cilium';
import { compareText, workloadIdOf, type PodClass } from './classes';
import { cannotReadLine, forbidden, joinedParts, joinNames, workloadText } from './format';
import { evaluateAuthorizationPolicies } from './istio';
import { isKubeDns, KUBE_DNS_TEXT, meshEgressGaps, meshEgressSentence } from './mesh-egress';
import { anyHolds, NETWORK_KINDS, networkEvaluator, selectedByOf, type AddressRule, type Holds, type NetworkEvaluator } from './network';
import { judgeObserved, type ObservedWorkload, type SeenCall } from './observed';
import { enforcerText, NO_ENFORCER } from './overview';
import { CILIUM_NOT_ENFORCED, podsOf, policyHref } from './policies';
import { admits, ALL, formatPorts, intersect, isEmpty, minus, NONE, union, type PortSet } from './ports';
import { classPairs } from './traffic';
import type { ClusterResources, NetworkPolicyObject, PolicyRef, WatchedKind } from './types';

/** `Every other workload in the cluster may call it now`, counted, and the ones the draft still lets in. */
export interface EveryCaller {
  readonly every: number;
  readonly only: readonly string[];
}

export interface PolicyEffect {
  /** The NetworkPolicies that select the workload now, also where Cilium's settings enforce none of them. */
  readonly selectedBy: readonly PolicyRef[];
  /**
   * For a workload no policy restricts the callers of, while the draft does: how many may call it now, and which still
   * may. Otherwise, the callers that may call it now and would be refused. Tell the two apart with Array.isArray, never
   * with `'every' in`: an array has an `every` of its own.
   */
  readonly callers: EveryCaller | readonly string[];
  /**
   * `Any address outside the cluster this policy does not name, on every port`: the callers outside the cluster that may
   * call it now and would be refused, as the destinations name the addresses it would no longer reach; null where the
   * draft refuses none more, and where it selects more workloads than this one, whose callers list then holds this line
   * for each of them.
   */
  readonly outsideCallers: string | null;
  /**
   * What it may reach now that it would not: workloads, and addresses outside, each with the ports it would lose. Where the
   * draft selects more workloads than this one, each line of every list starts with the workload it is about.
   */
  readonly destinations: readonly { readonly text: string; readonly note: string | null }[];
  /** The calls Kubescape saw that the policies allow or leave open now and the draft would refuse. */
  readonly seenRefused: readonly string[];
  /** Each pair of workloads Istio measured, one of them this one, that the draft leaves fewer than every port open between. */
  readonly measuredRefused: readonly { readonly pair: string; readonly text: string }[];
  /** What the mesh needs that the cluster with the draft keeps the workload from, each as the Overview's whole sentence, the workload first. */
  readonly meshGaps: readonly string[];
  /** The Overview found no NetworkPolicy enforcer, so the policy may do nothing; false where it cannot read the DaemonSets. */
  readonly noEnforcer: boolean;
  /** The Overview's line for NetworkPolicies netatlas may not read, where every list above is empty; null where it reads them. */
  readonly cannotRead: string | null;
  /**
   * The callers and destinations, by name and sorted, whose calls a rule netatlas does not evaluate decides with the
   * draft, so that it cannot tell whether the draft takes anything from them. They are in no list above.
   */
  readonly cannotTell: readonly string[];
  /** Cilium policies select the workload too, so the draft's allows add up with theirs and their denies win over it. */
  readonly ciliumAddsUp: boolean;
  /** The policy list's sentence for why Cilium enforces no policy, the draft included; null where it enforces them. */
  readonly notEnforced: string | null;
}

/** What the suggestion page says under the NetworkPolicies that select the workload now: a create adds to them, it replaces none. */
export const POLICIES_ADD_UP =
  'NetworkPolicies add up. This policy adds what it allows to theirs, and makes Kubernetes refuse everything else only on a side that no policy restricted before: ingress, egress or both.';

/** What would change says this when the Overview found no NetworkPolicy enforcer (`noEnforcer`). */
export const NO_ENFORCER_TEXT = 'netatlas found no NetworkPolicy enforcer in this cluster: this policy may do nothing.';

/** What the suggestion page says under POLICIES_ADD_UP where Cilium policies select the workload too (`ciliumAddsUp`). */
export const CILIUM_ADDS_UP =
  "Cilium policies select this workload too. Their allows add up with this policy's, and a Cilium deny rule refuses a call whatever this policy allows.";

/** The heading of the callers and destinations netatlas cannot tell about (`cannotTell`). */
export const CANNOT_TELL_HEADING = 'netatlas cannot tell what changes for these, because a rule it does not evaluate decides them:';

const LIST_SIZE = 10;

/** Each list shows ten entries, and how many more it holds. */
export function firstTen<T>(list: readonly T[]): { shown: readonly T[]; more: string | null } {
  return { shown: list.slice(0, LIST_SIZE), more: list.length > LIST_SIZE ? `and ${list.length - LIST_SIZE} more` : null };
}

/** One part of a line the page writes as it is: plain words where `href` is null, otherwise a link. */
export interface LinePart {
  readonly text: string;
  readonly href: string | null;
}

const words = (text: string): LinePart => ({ text, href: null });

/** `NetworkPolicies that select traffic / client now: none`, or each policy's name linking to its editor. */
export const selectedByParts = (cluster: string, w: { readonly namespace: string; readonly name: string }, selectedBy: readonly PolicyRef[]): readonly LinePart[] => [
  words(`NetworkPolicies that select ${workloadText(w.namespace, w.name)} now: `),
  ...(selectedBy.length ? joinedParts<LinePart>(selectedBy.map((p) => ({ text: p.name, href: policyHref(cluster, p) })), words) : [words('none')]),
];

/** `Every other workload in the cluster may call it now (6). With this policy: only shop / frontend.` */
export const callersText = (c: EveryCaller): string =>
  `Every other workload in the cluster may call it now (${c.every}). With this policy: ${c.only.length ? `only ${joinNames(c.only)}` : 'none'}.`;

const REFUSED_EVERY_PORT = 'refused on every port';

const openOnlyText = (ports: PortSet): string =>
  `open only on ${formatPorts(ports)}: Istio does not record the port of the calls it measured, so netatlas cannot tell whether they would pass`;

/** Beside Kubernetes DNS when the draft opens UDP 53 alone, as Kubescape writes its DNS rule. */
const DNS_OVER_TCP = `DNS answers too large for UDP use TCP 53. The editor's ${KUBE_DNS_TEXT} rule allows both.`;

const samePorts = (a: PortSet, b: PortSet): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether `after` lets through less than `before`: port sets are kept normal, so a part equals the whole only when nothing was lost. */
const loses = (before: PortSet, after: PortSet): boolean => !samePorts(intersect(before, after), before);

/**
 * `every port`, `every port but UDP 53`, `TCP 9090`: what the draft takes away. Every port less a few is said by what it
 * keeps, since every port has no list; ports already limited are said by the ones lost alone.
 */
function lostText(before: PortSet, after: PortSet): string {
  const kept = intersect(before, after);
  if (isEmpty(kept)) return formatPorts(before);
  return before === 'all' ? `${formatPorts(before)} but ${formatPorts(kept)}` : formatPorts(minus(before, kept));
}

/** The ports one workload may call another on, over each pair of their classes: for certain, and those netatlas cannot tell. */
function portsBetween(e: NetworkEvaluator, from: string, to: string): { readonly sure: PortSet; readonly maybe: PortSet } {
  return classPairs(from, to, e).reduce(
    (p, [a, b]) => {
      const v = e.pair(a, b);
      return { sure: union(p.sure, v.sure), maybe: union(p.maybe, v.maybe) };
    },
    { sure: NONE, maybe: NONE },
  );
}

/**
 * Whether the workload's ingress lets the caller in on some port. The caller's own egress does not keep it out, as the
 * page's sentence `Every other workload in the cluster may call it now` counts callers, but where that egress or the
 * ingress rests on a rule netatlas does not evaluate, and no port passes both for certain, it cannot tell.
 */
function letsIn(e: NetworkEvaluator, caller: string, id: string): Holds {
  const sides = classPairs(caller, id, e).map(([a, b]) => ({ ingress: e.ingress(b, a), pair: e.pair(a, b) }));
  if (sides.some((s) => !isEmpty(s.pair.sure))) return 'yes';
  if (sides.some((s) => !isEmpty(s.pair.maybe) || !isEmpty(s.ingress.maybe))) return 'cannot-tell';
  return sides.some((s) => !isEmpty(s.ingress.ports)) ? 'yes' : 'no';
}

const classesOf = (e: NetworkEvaluator, id: string): PodClass[] => e.classes.filter((c) => c.workloadId === id);

/** Whether the workload's ingress is restricted for certain, by a policy or by the settings, whoever calls. */
const ingressRestricted = (e: NetworkEvaluator, id: string): boolean => classesOf(e, id).some((c) => e.ingress(c, c).restricted);

/** One workload's part of what would change that netatlas can tell, and the peers it cannot tell about, by name. */
interface Told<T> {
  readonly told: T;
  readonly cannotTell: readonly string[];
}

/**
 * The callers it would refuse. They are counted by what its own ingress lets in (letsIn). A caller that could get in
 * before and whose way in rests on a rule netatlas does not evaluate, before or with the draft, is one it cannot tell
 * about.
 */
function callersOf(e: NetworkEvaluator, withDraft: NetworkEvaluator, id: string, others: readonly string[], nameOf: (id: string) => string): Told<PolicyEffect['callers']> {
  const names = (ids: readonly string[]) => ids.map(nameOf).sort(compareText);
  const after = new Map(others.map((o) => [o, letsIn(withDraft, o, id)]));
  if (!ingressRestricted(e, id) && ingressRestricted(withDraft, id)) {
    return { told: { every: others.length, only: names(others.filter((o) => after.get(o) === 'yes')) }, cannotTell: names(others.filter((o) => after.get(o) === 'cannot-tell')) };
  }
  const before = new Map(others.map((o) => [o, letsIn(e, o, id)]));
  const unsure = (o: string) => before.get(o) !== 'no' && after.get(o) !== 'yes' && (before.get(o) === 'cannot-tell' || after.get(o) === 'cannot-tell');
  return { told: names(others.filter((o) => before.get(o) === 'yes' && after.get(o) === 'no')), cannotTell: names(others.filter(unsure)) };
}

/**
 * Whether address rules let a call through on a port: a rule with no peers holds for every address, a block for the ones
 * inside it. A deny that holds refuses the call whatever an allow says; a rule netatlas cannot tell about decides
 * nothing for certain.
 */
function admitsAddress(rules: 'any' | readonly AddressRule[], address: string, port: number, protocol: string): Holds {
  if (rules === 'any') return 'yes';
  const holding = rules.filter((rule) => (rule.block === null || blockAdmits(rule.block, address)) && admits(rule.ports, port, protocol));
  const sure = (rule: AddressRule) => rule.cannotTell === undefined;
  const allows = holding.filter((rule) => !rule.deny), denies = holding.filter((rule) => rule.deny);
  if (denies.some(sure)) return 'no';
  if (allows.some(sure) && !denies.length) return 'yes';
  return allows.length ? 'cannot-tell' : 'no';
}

/** Whether the workload's ingress lets a call in from an address outside the cluster on the port: some class of it does. */
const letsInFrom = (e: NetworkEvaluator, id: string, address: string, port: number, protocol: string): Holds =>
  anyHolds(classesOf(e, id).map((c) => admitsAddress(e.sources(c), address, port, protocol)));

/** One side's address rules of a class: its egress's (the addresses it calls) or its ingress's (the addresses that call it). */
type AddressSide = (e: NetworkEvaluator, c: PodClass) => 'any' | readonly AddressRule[];
const toAddresses: AddressSide = (e, c) => e.addresses(c);
const fromAddresses: AddressSide = (e, c) => e.sources(c);

/**
 * The ports one side lets through with any address for certain: every port while no policy restricts it, else its
 * allows with no peer netatlas can tell about, less the ports a deny with no peer takes.
 */
function anyAddress(e: NetworkEvaluator, id: string, side: AddressSide): PortSet {
  const portsOf = (rules: readonly AddressRule[]) => rules.reduce((q, rule) => union(q, rule.ports), NONE);
  return classesOf(e, id).reduce((p, c) => {
    const rules = side(e, c);
    if (rules === 'any') return ALL;
    const peerless = rules.filter((rule) => rule.block === null);
    return union(p, minus(portsOf(peerless.filter((rule) => !rule.deny && rule.cannotTell === undefined)), portsOf(peerless.filter((rule) => rule.deny))));
  }, NONE);
}

/**
 * `Any address outside the cluster this policy does not name, on every port`: what one side would no longer let through
 * with the addresses outside; null when the draft takes nothing from them. The addresses a policy names stay open on
 * their ports; the draft's rules show them beside the lists.
 */
function anyAddressLost(e: NetworkEvaluator, withDraft: NetworkEvaluator, id: string, side: AddressSide): string | null {
  const before = anyAddress(e, id, side), after = anyAddress(withDraft, id, side);
  if (!loses(before, after)) return null;
  const names = classesOf(withDraft, id).some((c) => {
    const rules = side(withDraft, c);
    return rules !== 'any' && rules.some((rule) => rule.block !== null && !rule.deny);
  });
  return `Any address outside the cluster${names ? ' this policy does not name' : ''}, on ${lostText(before, after)}`;
}

/** For a peer whose ports rest on a rule netatlas does not evaluate, before or with the draft: whether the draft may take some of them. */
const mayLoseUnsure = (before: ReturnType<typeof portsBetween>, after: ReturnType<typeof portsBetween>): boolean =>
  !(samePorts(before.sure, after.sure) && samePorts(before.maybe, after.maybe)) && loses(union(before.sure, before.maybe), after.sure);

/**
 * What it may reach now and would not. A destination is judged by what both sides let through, so a port the callee
 * refuses anyway is not one the draft takes away. One whose ports rest on a rule netatlas does not evaluate is one it
 * cannot tell about.
 */
function destinationsOf(
  r: ClusterResources,
  e: NetworkEvaluator,
  withDraft: NetworkEvaluator,
  id: string,
  others: readonly string[],
  nameOf: (id: string) => string,
): Told<PolicyEffect['destinations']> {
  const isDns = (o: string) => r.pods.some((p) => workloadIdOf(p) === o && isKubeDns(p.labels));
  const cannotTell: string[] = [];
  const workloads = others.flatMap((o) => {
    const ports = { before: portsBetween(e, id, o), after: portsBetween(withDraft, id, o) };
    if (!isEmpty(ports.before.maybe) || !isEmpty(ports.after.maybe)) {
      if (mayLoseUnsure(ports.before, ports.after)) cannotTell.push(nameOf(o));
      return [];
    }
    const before = ports.before.sure, after = ports.after.sure;
    if (!loses(before, after)) return [];
    const kept = intersect(before, after);
    const dnsOverUdpOnly = isDns(o) && admits(kept, 53, 'UDP') && !admits(kept, 53, 'TCP');
    return [{ text: `${isDns(o) ? KUBE_DNS_TEXT : nameOf(o)}, on ${lostText(before, after)}`, note: dnsOverUdpOnly ? DNS_OVER_TCP : null }];
  });
  const outside = anyAddressLost(e, withDraft, id, toAddresses);
  return { told: [...workloads.sort((a, b) => compareText(a.text, b.text)), ...(outside ? [{ text: outside, note: null }] : [])], cannotTell };
}

/**
 * Each pair Istio measured, one of them a workload the draft selects, whose ports the draft changes. Istio's figures name
 * no port, so a pair the draft leaves some port open between may still have its calls refused, and one whose ports the
 * draft leaves as they were makes the same calls with it as without it.
 */
function measuredOf(e: NetworkEvaluator, withDraft: NetworkEvaluator, ids: readonly string[], measured: readonly { from: string; to: string }[], nameOf: (id: string) => string): PolicyEffect['measuredRefused'] {
  return measured.flatMap((m) => {
    if (!ids.includes(m.from) && !ids.includes(m.to)) return [];
    // A pair one of whose workloads no longer runs has no ports to compare, and none the draft could close.
    if (!classPairs(m.from, m.to, withDraft).length) return [];
    const before = portsBetween(e, m.from, m.to), after = portsBetween(withDraft, m.from, m.to);
    // A pair a rule netatlas does not evaluate decides is among the callers or destinations it cannot tell about.
    if (!isEmpty(before.maybe) || !isEmpty(after.maybe)) return [];
    const open = after.sure;
    if (!loses(before.sure, open)) return [];
    return [{ pair: `${nameOf(m.from)} to ${nameOf(m.to)}`, text: isEmpty(open) ? REFUSED_EVERY_PORT : openOnlyText(open) }];
  });
}

/**
 * Where netatlas may not read the NetworkPolicies, the reader gives them as an empty list, which would read as none: so
 * nothing is worked out from it, and the line says why. The enforcer is read from the DaemonSets, so its warning stands.
 */
/**
 * The whole effect where a kind of the network's policies cannot be read: one of them could already restrict the
 * workload or refuse any caller, so nothing is worked out, and the line names each kind it may not read.
 */
const policiesUnread = (r: ClusterResources, kinds: readonly WatchedKind[]): PolicyEffect => ({
  selectedBy: [],
  callers: [],
  outsideCallers: null,
  destinations: [],
  seenRefused: [],
  measuredRefused: [],
  meshGaps: [],
  noEnforcer: enforcerText(r) === NO_ENFORCER,
  cannotRead: kinds.map(cannotReadLine).join(' '),
  cannotTell: [],
  ciliumAddsUp: false,
  notEnforced: notEnforcedText(r),
});

/** The policy list's sentence where Cilium enforces no policy, which takes the draft with it; null where it enforces them. */
function notEnforcedText(r: ClusterResources): string | null {
  const enforced = ciliumEnforced(r);
  return enforced === 'never' || enforced === 'audit' ? CILIUM_NOT_ENFORCED[enforced] : null;
}

/**
 * What creating `draft` for the workload `workloadId` would change in `r`. `observed` is the workload's record as the
 * cluster is now, null where Kubescape is not read; `measured` the pairs of workloads Istio measured in the last 24
 * hours, null where the cluster names no Prometheus.
 */
export function policyEffect(
  r: ClusterResources,
  workloadId: string,
  draft: NetworkPolicyObject,
  observed: ObservedWorkload | null,
  measured: readonly { from: string; to: string }[] | null,
): PolicyEffect {
  // The draft adds up with the policies of every network kind.
  const unread = NETWORK_KINDS.filter((k) => forbidden(r, k));
  if (unread.length) return policiesUnread(r, unread);
  const withDraftResources: ClusterResources = { ...r, networkPolicies: [...r.networkPolicies, draft] };
  const e = networkEvaluator(r), withDraft = networkEvaluator(withDraftResources), istio = evaluateAuthorizationPolicies(r);
  const workloads = new Map(r.pods.map((p) => [workloadIdOf(p), workloadText(p.namespace, p.workload.name)]));
  const nameOf = (id: string) => workloads.get(id) ?? id;
  // Kubescape's selector may select another workload's pods too (a canary with the same labels): the draft changes what
  // each of them may do, the page's workload first, then the others by name.
  const alsoSelected = [...new Set(podsOf(draft, r).map(workloadIdOf))].filter((id) => id !== workloadId).sort((a, b) => compareText(nameOf(a), nameOf(b)));
  const selected = [workloadId, ...alsoSelected];
  const about = (id: string, text: string) => (alsoSelected.length ? `${nameOf(id)}: ${text}` : text);
  const others = [...workloads.keys()].filter((id) => !selected.includes(id)).sort(compareText);
  const gaps = meshEgressGaps(withDraftResources, withDraft);
  // The draft changes no AuthorizationPolicy, so a call newly refused is one its NetworkPolicy layer refuses. A call in
  // from an address is judged on the workload's ingress alone: the Istio layer netatlas judges reads pairs of workloads.
  const newlyRefused = ({ from, to, protocol, port }: SeenCall): boolean => {
    if (typeof from !== 'string') return letsInFrom(e, workloadId, from.address, port, protocol) === 'yes' && letsInFrom(withDraft, workloadId, from.address, port, protocol) === 'no';
    const call = { from, to, protocol, port };
    return judgeObserved(withDraftResources, withDraft, istio, call) === 'refused' && judgeObserved(r, e, istio, call) !== 'refused';
  };
  const callers = new Map(selected.map((id) => [id, callersOf(e, withDraft, id, others, nameOf)]));
  const destinations = new Map(selected.map((id) => [id, destinationsOf(r, e, withDraft, id, others, nameOf)]));
  // Every policy that selects the workload, also one the settings do not enforce, which a person must still find.
  const selectedBy = selectedByOf(r, workloadId);
  return {
    selectedBy: selectedBy.filter((p) => p.kind === 'NetworkPolicy'),
    // With one workload selected, its callers keep their two forms; with more, each workload's are lines that name it.
    callers: alsoSelected.length
      ? selected.flatMap((id) => {
          const theirs = callers.get(id)?.told ?? [];
          const outside = anyAddressLost(e, withDraft, id, fromAddresses);
          return [...(Array.isArray(theirs) ? theirs : [callersText(theirs as EveryCaller)]), ...(outside ? [outside] : [])].map((text) => about(id, text));
        })
      : (callers.get(workloadId)?.told ?? []),
    outsideCallers: alsoSelected.length ? null : anyAddressLost(e, withDraft, workloadId, fromAddresses),
    destinations: selected.flatMap((id) => (destinations.get(id)?.told ?? []).map((d) => ({ ...d, text: about(id, d.text) }))),
    // Only the page's workload's record is read here, so its calls alone are judged.
    seenRefused: (observed?.calls ?? []).filter(newlyRefused).map((c) => about(workloadId, c.text)),
    measuredRefused: measuredOf(e, withDraft, selected, measured ?? [], nameOf),
    meshGaps: selected.flatMap((id) => {
      // A workload with no pod running has no class, so no gap either.
      const own = r.pods.find((p) => workloadIdOf(p) === id);
      return own ? (gaps.get(id) ?? []).map((g) => meshEgressSentence(own.namespace, own.workload.name, g)) : [];
    }),
    noEnforcer: enforcerText(r) === NO_ENFORCER,
    cannotRead: null,
    cannotTell: [...new Set(selected.flatMap((id) => [...(callers.get(id)?.cannotTell ?? []), ...(destinations.get(id)?.cannotTell ?? [])].map((name) => about(id, name))))].sort(compareText),
    ciliumAddsUp: selectedBy.some((p) => p.kind === 'CiliumNetworkPolicy' || p.kind === 'CiliumClusterwideNetworkPolicy'),
    notEnforced: notEnforcedText(r),
  };
}
