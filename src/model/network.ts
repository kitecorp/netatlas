import { blockAdmits, blockMayAdmit, isEveryAddress } from './cidr';
import { checksOf, ciliumEntries, enforcementOf, hostFirewallMayBeOn, networkPoliciesEnforced, nodeReachesItsPods, REASON } from './cilium';
import { classText, compareText, OUTSIDE, podClasses, uniqueRefs, type PodClass } from './classes';
import { netpolEntries } from './netpol';
import { isEveryPeer, type Enforcement, type Entry, type Holds, type OutsidePeer, type Peer, type Side } from './network-entry';
import { ALL, EACH_DESTINATION, intersect, isEmpty, minus, NONE, union, type PortSet } from './ports';
import type { ClusterResources, IPBlock, PolicyRef, WatchedKind } from './types';

// Readers of the network layer find what it shares with the translations here too.
export { anyHolds, AS_WRITTEN, type Enforcement, type Entry, type Holds, type Peer, type Side } from './network-entry';

/**
 * Whether an outside peer draws a line to the Internet: an address block, names whose addresses netatlas does not
 * resolve, or addresses netatlas cannot tell, such as the API server's.
 */
const drawsLine = (o: OutsidePeer): boolean => o.block !== null || !!o.names?.length || o.cannotTell !== undefined;

/** An address rule with the words the map's line to the Internet names its peer by. */
type NamedRule = AddressRule & { readonly text: string };

/** Whether a deny's block covers the whole of an allow's: a deny of no block covers every address and every name. */
const covers = (deny: AddressRule, allow: AddressRule): boolean =>
  deny.block === null ? !deny.names?.length : allow.block !== null && blockAdmits(deny.block, allow.block.cidr);

/**
 * A side's allow rules toward addresses after its denies, which win over every allow: a deny that holds for certain and
 * covers an allow's whole block takes its ports, a deny netatlas cannot tell holds marks what is left with its reason,
 * and an allow left with no port is dropped. The map's lines to the Internet are drawn from this, and Outbound's range
 * rows can read the same.
 */
export function allowedAfterDenies<R extends AddressRule>(rules: readonly R[]): R[] {
  const denies = rules.filter((x) => x.deny && !x.settings);
  return rules.flatMap((allow): R[] => {
    if (allow.deny || allow.settings) return [];
    const covering = denies.filter((d) => covers(d, allow));
    const ports = covering.filter((d) => d.cannotTell === undefined).reduce((left, d) => minus(left, d.ports), allow.ports);
    if (isEmpty(ports)) return [];
    const mayDeny = covering.find((d) => d.cannotTell !== undefined && !isEmpty(intersect(d.ports, ports)));
    return [{ ...allow, ports, ...(allow.cannotTell === undefined && mayDeny && { cannotTell: mayDeny.cannotTell }) }];
  });
}

/**
 * The policies of the denies that take a part of what an allow toward addresses still lets through, as a deny of the
 * private ranges beside an allow of every address. The allow keeps its line, so the workload names them among the
 * policies that refuse some of its calls.
 */
function partlyDenying(rules: readonly AddressRule[]): PolicyRef[] {
  const left = allowedAfterDenies(rules);
  return rules.flatMap(({ deny, settings, via, block, ports }) =>
    deny && !settings && via && block && left.some((a) => a.block !== null && blockMayAdmit(a.block, block.cidr) && !isEmpty(intersect(a.ports, ports))) ? [via] : [],
  );
}

/**
 * Entries judged together. In a set tier a deny wins, allows add up, and one entry that asks for default deny restricts
 * the side. `onlyWhereNoneSelected`: the tier decides a side only where no entry of the tiers above selected the pod.
 */
export interface Tier {
  readonly kind: 'set' | 'ordered';
  readonly entries: readonly Entry[];
  readonly onlyWhereNoneSelected?: true;
}

/** A rule or a setting netatlas did not evaluate that could change the verdict. With no policy, a setting decides. */
export interface CannotTell {
  readonly policy?: PolicyRef;
  readonly reason: string;
}

/**
 * The items left once a reason a policy gives is not said again without the policy's name, so that a person reads each
 * reason once: a rule may name a pod for a reason that the side also gives with no policy.
 */
export function oncePerReason<T>(items: readonly T[], reasonOf: (x: T) => string, named: (x: T) => boolean): T[] {
  const byPolicy = new Set(items.filter(named).map(reasonOf));
  return items.filter((x) => named(x) || !byPolicy.has(reasonOf(x)));
}

/** What one side of a call lets through. `ports` is sure; `maybe` is what netatlas cannot tell, outside `ports`. */
export interface SideVerdict {
  /** Restricted for certain: an entry whose subject holds asks for default deny, or the settings always enforce. */
  readonly restricted: boolean;
  readonly restrictedBy: readonly PolicyRef[];
  readonly ports: PortSet;
  /** The policies whose allows hold for the call. */
  readonly via: readonly PolicyRef[];
  readonly maybe: PortSet;
  /** The ports that pass, or may pass, where only some requests pass. */
  readonly someRequests: PortSet;
  /** The denies that hold, or may hold, and take a port the allows would let through. */
  readonly refusedBy: readonly PolicyRef[];
  readonly cannotTell: readonly CannotTell[];
}

/** Settings that turn enforcement off: every port passes, and no policy restricts, lets through or refuses anything. */
const NOT_ENFORCED: SideVerdict = { restricted: false, restrictedBy: [], ports: ALL, via: [], maybe: NONE, someRequests: NONE, refusedBy: [], cannotTell: [] };

/** One entry as it stands for this call: whether it holds for certain or may hold, and its ports on the call's destination. */
interface Judged {
  readonly entry: Entry;
  readonly subject: Holds;
  readonly onPeer: Holds;
  readonly holds: boolean;
  readonly mayHold: boolean;
  readonly ports: PortSet;
}

const portsOf = (judged: readonly Judged[]): PortSet => judged.reduce((all, j) => union(all, j.ports), NONE);

/**
 * Why netatlas cannot tell whether an entry holds for a call: where only the peer cannot tell, the peer's own reason,
 * which may name it; otherwise the entry's. Every translation sets one of them wherever its subject or its peer cannot
 * tell (Entry `why`, `whyOf`), so the empty text stands for a translation that broke that rule.
 */
const whyMayHold = (entry: Entry, subject: Holds, onPeer: Holds, peer: Peer): string =>
  (subject === 'yes' && onPeer === 'cannot-tell' ? entry.whyOf?.(peer) : undefined) ?? entry.why ?? '';

/** Default deny covers every peer, so an entry restricts its side wherever it selects the pod, whatever its peer. */
const restricts = (entry: Entry, subject: Holds): boolean => entry.defaultDeny && subject === 'yes';

/**
 * Whether the settings restrict a side of `self` whatever its policies say. Mode always does, except for a pod on a
 * node's network: it has its node's identity, which Cilium restricts only through the host firewall, and then to what
 * host policies allow, which netatlas does not evaluate.
 */
function modeRestricts(e: Enforcement, self: PodClass): Holds {
  if (e.mode !== 'always') return 'no';
  if (!self.hostNetwork) return 'yes';
  return e.hostFirewall ? 'cannot-tell' : 'no';
}

/**
 * Decides one side of a call: `self`'s ingress from `peer`, or its egress to `peer`.
 *
 * Only set tiers are built, so the entries of every tier are judged as one set. An entry holds when its subject and its
 * peer both say yes, and may hold when neither says no. Netatlas cannot tell which way an entry that may hold goes, so
 * the verdict is worked out twice: once as strict as those entries and the settings could make it, once as loose. What
 * the strictest case lets through is sure; what only the loosest case lets through is `maybe`.
 */
export function decide(tiers: readonly Tier[], side: Side, self: PodClass, peer: Peer, e: Enforcement): SideVerdict {
  if (e.mode === 'off') return NOT_ENFORCED;
  // A named port means the destination pod's port of that name: self is the destination on ingress, the peer on egress.
  // An address has no pod to resolve a name on.
  const dst: PodClass | 'address' = side === 'ingress' ? self : 'class' in peer ? peer.class : 'address';
  const judged: Judged[] = tiers
    .flatMap((t) => t.entries)
    .filter((entry) => entry.side === side)
    .map((entry) => {
      const subject = entry.subject(self), onPeer = entry.peer(peer);
      const holds = subject === 'yes' && onPeer === 'yes';
      return { entry, subject, onPeer, holds, mayHold: !holds && subject !== 'no' && onPeer !== 'no', ports: entry.ports(dst) };
    });
  const allows = judged.filter((j) => j.entry.action === 'allow');
  const denies = judged.filter((j) => j.entry.action === 'deny');
  const allowSure = portsOf(allows.filter((j) => j.holds));
  const allowMaybe = portsOf(allows.filter((j) => j.mayHold));
  const refusedSure = portsOf(denies.filter((j) => j.holds));
  const refusedMaybe = portsOf(denies.filter((j) => j.mayHold));

  const restricting = judged.filter((j) => restricts(j.entry, j.subject));
  const byMode = modeRestricts(e, self);
  const restricted = byMode === 'yes' || restricting.length > 0;
  // Unread settings may enforce always, and a subject that cannot tell may select self: either may restrict the side.
  const mayBeRestricted = restricted || byMode === 'cannot-tell' || e.mode === 'unknown' || judged.some((j) => j.entry.defaultDeny && j.subject === 'cannot-tell');

  // Strictest: only allows that hold let ports in, and every deny that may hold takes its ports.
  const sure = minus(minus(mayBeRestricted ? allowSure : ALL, refusedSure), refusedMaybe);
  // A caller on a node's network has its node's identity, and the settings may let each node into the pods on it on
  // every port, whatever the allows say: it gets in where it runs on self's node, which netatlas does not know. A deny
  // still wins over that allow.
  const fromNode = side === 'ingress' && restricted && !!e.nodeReachesItsPods && 'class' in peer && peer.class.hostNetwork;
  const allowed = union(allowSure, allowMaybe);
  // Loosest: allows that may hold let ports in too, and only denies that hold take theirs. Unread settings may enforce
  // nothing at all, so then every port may pass.
  const letThrough = restricted ? (fromNode ? ALL : allowed) : ALL;
  const loose = e.mode === 'unknown' ? ALL : minus(letThrough, refusedSure);

  // Rules on each request lose their effect where another allow that holds opens the same port to every request. One
  // that only may hold is not counted, so a port may say only some requests pass where all of them do.
  const someRequests = minus(
    intersect(portsOf(allows.filter((j) => (j.holds || j.mayHold) && j.entry.someRequests)), loose),
    portsOf(allows.filter((j) => j.holds && !j.entry.someRequests)),
  );

  const cannotTell = new Map<string, CannotTell>();
  // The settings come first, because they could change every port of every side.
  if (e.mode === 'unknown') cannotTell.set('', { reason: e.reason ?? '' });
  if (byMode === 'cannot-tell') cannotTell.set('mode', { reason: REASON.hostAlways(classText(self)) });
  if (fromNode && !isEmpty(minus(minus(ALL, refusedSure), allowed))) cannotTell.set('node', { reason: REASON.hostNetwork(classText(peer.class)) });
  // An entry that may restrict a side no other entry restricts for certain decides the call whatever its peer: without
  // it every port passes, with it only what the allows let through.
  const mayRestrict = (j: Judged) => !restricted && j.entry.defaultDeny && j.subject === 'cannot-tell';
  for (const { entry, subject, onPeer } of judged.filter((j) => j.mayHold || mayRestrict(j))) {
    // Where only the peer cannot tell, its own reason may name it.
    const { kind, namespace, name } = entry.policy, reason = whyMayHold(entry, subject, onPeer, peer);
    cannotTell.set(`${kind}/${namespace}/${name}/${reason}`, { policy: entry.policy, reason });
  }

  return {
    restricted,
    restrictedBy: uniqueRefs(restricting.map((j) => j.entry.policy)),
    ports: sure,
    via: uniqueRefs(allows.filter((j) => j.holds).map((j) => j.entry.policy)),
    maybe: minus(loose, sure),
    someRequests,
    // A deny refuses the call only where something would let it through; with nothing to take, it is not why the call fails.
    refusedBy: uniqueRefs(denies.filter((j) => (j.holds || j.mayHold) && !isEmpty(intersect(j.ports, letThrough))).map((j) => j.entry.policy)),
    cannotTell: [...cannotTell.values()],
  };
}

/** A rule's address block and the ports it opens to it, or from it on ingress; `block` null is a rule with no peers, which admits any address. */
export interface AddressRule {
  readonly block: IPBlock | null;
  readonly ports: PortSet;
  readonly via?: PolicyRef;
  /** The rule refuses the block on its ports instead of letting it through. */
  readonly deny?: true;
  readonly names?: readonly string[];
  /** Why netatlas cannot tell whether the rule holds for the block. */
  readonly cannotTell?: string;
  /**
   * The rule stands for settings netatlas cannot read, which could let every address through or none, whatever the
   * other rules say: it may admit every address on every port, and it may override a deny.
   */
  readonly settings?: true;
}

/** What a call from one class to another passes, both sides joined port by port. */
export interface PairVerdict {
  /** The ports both sides let through for certain. */
  readonly sure: PortSet;
  /** The ports both sides may let through, outside `sure`. */
  readonly maybe: PortSet;
  readonly someRequests: PortSet;
  /** Either side is restricted for certain, so the pair is judged by policies, whether or not a port passes. */
  readonly covered: boolean;
  readonly via: readonly PolicyRef[];
  readonly refusedBy: readonly PolicyRef[];
  /** Why netatlas cannot tell, each once, the calling side's first. */
  readonly reasons: readonly string[];
}

/** The network's policies of one cluster, asked one pair of classes at a time. */
export interface NetworkEvaluator {
  readonly classes: readonly PodClass[];
  /** What a's egress lets through to b; named ports resolve on b. */
  egress(a: PodClass, b: PodClass): SideVerdict;
  /** What b's ingress lets in from a; named ports resolve on b. */
  ingress(b: PodClass, a: PodClass): SideVerdict;
  /** The ports a may call b on for certain: what both sides let through, whether or not the map draws an edge. */
  between(a: PodClass, b: PodClass): PortSet;
  pair(a: PodClass, b: PodClass): PairVerdict;
  /**
   * The address rules of a's egress; 'any' when no policy restricts it. Where netatlas cannot read the settings, its own
   * rules and one `settings` rule of every address that netatlas cannot tell, with the settings' reason.
   */
  addresses(a: PodClass): 'any' | readonly AddressRule[];
  /** The address rules of b's ingress, the callers outside the cluster it lets in; 'any' when no policy restricts it. Named ports resolve on b. */
  sources(b: PodClass): 'any' | readonly AddressRule[];
  /** The cluster serves Cilium's kinds, so the words that name the network's policies name Cilium's too. */
  readonly ciliumServed: boolean;
}

export interface NetworkEdge {
  readonly from: string;
  readonly to: string;
  readonly ports: PortSet;
  /** The address block of an edge from or to OUTSIDE, as text. */
  readonly peer?: string;
  readonly via: readonly PolicyRef[];
  /** Set when netatlas cannot tell whether the ports pass: the edge is one it may draw only as unsure. */
  readonly reason?: string;
  readonly someRequests?: true;
}

/** A rule with no peers: it lets in (or out) anything, in this cluster or outside it, so it is a mark, not an edge to every workload. */
export interface AnyPeerRule {
  readonly workload: string;
  readonly side: Side;
  readonly ports: PortSet;
  readonly via: readonly PolicyRef[];
}

export interface NetworkResult {
  /** The policies that restrict each side of a workload. A workload with no entry is open both ways. */
  readonly covered: ReadonlyMap<string, { readonly ingress: readonly PolicyRef[]; readonly egress: readonly PolicyRef[] }>;
  readonly edges: readonly NetworkEdge[];
  readonly anyPeer: readonly AnyPeerRule[];
  /**
   * Each workload whose ingress rules with no peers together cover every port, with the policies that let any caller in
   * (`anyCallerPolicies`).
   */
  readonly anyCaller: ReadonlyMap<string, readonly PolicyRef[]>;
  /**
   * The workloads that a rule with peers lets in from, or out to, everything: every address of a family on every port, or
   * every pod of every namespace on any port (`allowsEverything`). Such a rule restricts nothing, though it names peers.
   */
  readonly allowAll: ReadonlySet<string>;
  /** The workloads with a side that policies restrict for some of their pods and not for others (`partlyRestricted`). */
  readonly partlyRestricted: ReadonlySet<string>;
  /** Every policy that selects a workload, whether or not the settings enforce it. */
  readonly selectedBy: ReadonlyMap<string, readonly PolicyRef[]>;
  /** The policies that refuse a call a workload makes or takes. */
  readonly refusedBy: ReadonlyMap<string, readonly PolicyRef[]>;
  /** What netatlas cannot tell of a workload's calls, and on which side. */
  readonly cannotTell: ReadonlyMap<string, readonly (CannotTell & { readonly side: Side })[]>;
  /** The denies of every peer that together refuse every port on a side of a workload, by side; a workload with none has no entry. */
  readonly refusesEvery: ReadonlyMap<string, Readonly<Record<Side, readonly PolicyRef[]>>>;
  /** The sides of each workload that nothing restricts for certain and a policy netatlas cannot tell may restrict. */
  readonly mayBeRestricted: ReadonlyMap<string, readonly Side[]>;
  /** The settings are in mode always, the cluster's flag; `restrictedByMode` names the workloads it restricts. */
  readonly allRestrictedByMode: boolean;
  /**
   * The workloads whose every side the settings restrict, with or without a policy: under mode always, each one with no
   * pod on its node's network, whose sides Cilium restricts only through the host firewall.
   */
  readonly restrictedByMode: ReadonlySet<string>;
  /** What each workload's rules let through that the map draws no line for, such as ICMP types, by side and peer. */
  readonly protocols: ReadonlyMap<string, readonly ProtocolRule[]>;
}

/** One protocol with no port to draw that a workload's rule lets through, toward or from one peer, as the panel lists it. */
export interface ProtocolRule {
  readonly side: Side;
  readonly peer: string;
  readonly text: string;
  /** Why netatlas cannot tell whether Cilium lets it through: a deny, or the peer's own side, may refuse it. */
  readonly cannotTell?: string;
}

const SIDES: readonly Side[] = ['ingress', 'egress'];

/** The policy kinds of the network's layer, in the order of the kinds of line. */
export const NETWORK_KINDS = ['networkpolicies', 'ciliumnetworkpolicies', 'ciliumclusterwidenetworkpolicies'] as const satisfies readonly WatchedKind[];

/** The network's policies as entries: every one that selects pods, and the tiers of those the settings enforce. */
function translated(r: ClusterResources): { readonly listed: readonly Entry[]; readonly tiers: readonly Tier[] } {
  const netpol = netpolEntries(r), cilium = ciliumEntries(r, checksOf(r));
  const listed = [...netpol, ...cilium];
  // NetworkPolicies and Cilium's policies are one set, whose allows add up: Cilium enforces both kinds in one datapath,
  // so a caller either kind lets in gets in. Cilium can be set to ignore NetworkPolicies.
  return { listed, tiers: [{ kind: 'set', entries: networkPoliciesEnforced(r) ? listed : cilium }] };
}

/** The tiers of the network's policies, as the settings enforce them. */
export const tiersOf = (r: ClusterResources): readonly Tier[] => networkOf(r).tiers;

interface Network {
  readonly classes: readonly PodClass[];
  readonly tiers: readonly Tier[];
  readonly entries: readonly Entry[];
  /** Every entry that selects pods, the ones the settings do not enforce among them. */
  readonly listed: readonly Entry[];
  readonly enforcement: Enforcement;
  /** The tiers of one side of a class, left with only the entries that may select it. */
  readonly tiersFor: (side: Side, self: PodClass) => readonly Tier[];
  readonly ciliumServed: boolean;
}

/**
 * The policies are translated once per resources object: the reader hands over a new object on every change and the
 * same one otherwise, so the map, the evaluator of each page and what would change share one translation, and an edit
 * of a draft, which makes a new object, translates only that one.
 */
const networks = new WeakMap<ClusterResources, Network>();

function networkOf(r: ClusterResources): Network {
  const cached = networks.get(r);
  if (cached) return cached;
  const classes = podClasses(r.pods), { listed, tiers } = translated(r);
  // A map asks about every pair its rules name, so each class keeps the few entries that may select it instead of
  // judging every entry of the cluster on every call. An entry that does not select a class changes none of its verdicts.
  const narrowed = new WeakMap<PodClass, Readonly<Record<Side, readonly Tier[]>>>();
  const tiersFor = (side: Side, self: PodClass) => {
    let own = narrowed.get(self);
    if (!own) {
      const keep = (s: Side) => tiers.map((t) => ({ ...t, entries: t.entries.filter((x) => x.side === s && x.subject(self) !== 'no') }));
      own = { ingress: keep('ingress'), egress: keep('egress') };
      narrowed.set(self, own);
    }
    return own[side];
  };
  const enforcement: Enforcement = {
    ...enforcementOf(r),
    ...(nodeReachesItsPods(r) && { nodeReachesItsPods: true as const }),
    ...(hostFirewallMayBeOn(r) && { hostFirewall: true as const }),
  };
  const net = { classes, tiers, entries: tiers.flatMap((t) => t.entries), listed, enforcement, tiersFor, ciliumServed: r.ciliumPolicies !== 'not-installed' };
  networks.set(r, net);
  return net;
}

/** A call passes a port only where both sides let it through: for certain where both are sure, unsure where either is. */
function joinSides(out: SideVerdict, inn: SideVerdict): PairVerdict {
  const sure = intersect(out.ports, inn.ports);
  const passes = intersect(union(out.ports, out.maybe), union(inn.ports, inn.maybe));
  return {
    sure,
    maybe: minus(passes, sure),
    someRequests: intersect(union(out.someRequests, inn.someRequests), passes),
    covered: out.restricted || inn.restricted,
    via: uniqueRefs([...out.via, ...inn.via]),
    refusedBy: uniqueRefs([...out.refusedBy, ...inn.refusedBy]),
    reasons: [...new Set([...out.cannotTell, ...inn.cannotTell].map((c) => c.reason))],
  };
}

/**
 * A side's address rules. A call out goes to an address, which has no container ports to resolve a name on, so a rule
 * left with no port admits no address and is not listed; a call in resolves it on self, as the map's edges do.
 */
function addressRules(tiers: readonly Tier[], side: Side, self: PodClass, e: Enforcement): 'any' | AddressRule[] {
  if (e.mode === 'off') return 'any';
  const entries = tiers.flatMap((t) => t.entries).filter((x) => x.action !== 'pass');
  const own = entries.filter((x) => x.subject(self) === 'yes'), unsure = entries.filter((x) => x.subject(self) === 'cannot-tell');
  const byMode = modeRestricts(e, self);
  const restricted = byMode === 'yes' || own.some((x) => restricts(x, 'yes'));
  // An entry that may select self may restrict the side to its rules, or not: then every address may pass.
  const mayRestrict = unsure.find((x) => x.defaultDeny);
  if (!restricted && byMode === 'no' && e.mode !== 'unknown' && !mayRestrict) return 'any';
  const unsureRules = unsure.flatMap((x) => ownAddressRules([x], side, self).map((rule): AddressRule => ({ ...rule, cannotTell: rule.cannotTell ?? x.why ?? '' })));
  const maybeOpen: AddressRule[] = !restricted && byMode === 'no' && e.mode !== 'unknown' && mayRestrict ? [{ block: null, ports: ALL, cannotTell: mayRestrict.why ?? '' }] : [];
  // Unread settings may enforce always, which would refuse every address no rule names, or nothing, which would let
  // every address through whatever the rules say: so every address may pass or not, for the settings' reason. A host
  // firewall that may restrict a pod on a node's network may likewise let every address through or only some.
  const unsureSettings: AddressRule[] =
    e.mode === 'unknown'
      ? [{ block: null, ports: ALL, cannotTell: e.reason ?? '', settings: true }]
      : byMode === 'cannot-tell'
        ? [{ block: null, ports: ALL, cannotTell: REASON.hostAlways(classText(self)) }]
        : [];
  return [...ownAddressRules(own, side, self), ...unsureRules, ...unsureSettings, ...maybeOpen];
}

/** The address rules of a side's own entries, in their order. */
function ownAddressRules(own: readonly Entry[], side: Side, self: PodClass): AddressRule[] {
  return own.flatMap((entry) => {
    const ports = entry.ports(side === 'ingress' ? self : 'address');
    if (isEmpty(ports)) return [];
    return entry.outside.map(
      (o): AddressRule => ({
        block: o.block,
        ports,
        via: entry.policy,
        ...(entry.action === 'deny' && { deny: true as const }),
        ...(o.names && { names: o.names }),
        ...(o.cannotTell !== undefined && { cannotTell: o.cannotTell }),
      }),
    );
  });
}

function evaluatorOf({ classes, tiersFor, enforcement, ciliumServed }: Network): NetworkEvaluator {
  const egress = (a: PodClass, b: PodClass) => decide(tiersFor('egress', a), 'egress', a, { class: b }, enforcement);
  const ingress = (b: PodClass, a: PodClass) => decide(tiersFor('ingress', b), 'ingress', b, { class: a }, enforcement);
  return {
    classes,
    egress,
    ingress,
    between: (a, b) => intersect(egress(a, b).ports, ingress(b, a).ports),
    pair: (a, b) => joinSides(egress(a, b), ingress(b, a)),
    addresses: (a) => addressRules(tiersFor('egress', a), 'egress', a, enforcement),
    sources: (b) => addressRules(tiersFor('ingress', b), 'ingress', b, enforcement),
    ciliumServed,
  };
}

/**
 * The network evaluation of one cluster. Classes are found by their labels, so a class reads the same whether it is one
 * of the evaluator's own `classes` or comes from podClasses of the same `r.pods`.
 */
export function networkEvaluator(r: ClusterResources): NetworkEvaluator {
  return evaluatorOf(networkOf(r));
}

/**
 * A class and the entries of one side that select it, in the order of the policies: `entries` select it for certain,
 * `unsure` may, where netatlas cannot tell whether their subject holds.
 */
interface Selected {
  readonly self: PodClass;
  readonly entries: Entry[];
  readonly unsure: Entry[];
}

/** The entries that restrict a side of a class, which make the side default deny. */
const restrictingEntries = (s: Selected | undefined): Entry[] => s?.entries.filter((x) => restricts(x, 'yes')) ?? [];

/**
 * The entries that select each class, or may, by side, keyed by class in the order the first of them came. One that
 * may select it is kept: dropping it would read the class as one no policy selects, which netatlas does not know.
 */
function selectionOf(entries: readonly Entry[], classes: readonly PodClass[]): Record<Side, Map<string, Selected>> {
  const selected: Record<Side, Map<string, Selected>> = { ingress: new Map(), egress: new Map() };
  for (const entry of entries) {
    if (entry.action === 'pass') continue;
    for (const c of classes) {
      const subject = entry.subject(c);
      if (subject === 'no') continue;
      const m = selected[entry.side], own = m.get(c.id) ?? { self: c, entries: [], unsure: [] };
      (subject === 'yes' ? own.entries : own.unsure).push(entry);
      m.set(c.id, own);
    }
  }
  return selected;
}

/**
 * Every policy that selects one workload, or may, whether or not the settings enforce it, as `selectedBy` of
 * evaluateNetwork names it: worked out from the selection of that workload's classes alone, without judging any call.
 */
export function selectedByOf(r: ClusterResources, workloadId: string): readonly PolicyRef[] {
  const net = networkOf(r);
  return selectedByMap(selectionOf(net.listed, net.classes.filter((c) => c.workloadId === workloadId))).get(workloadId) ?? [];
}

const results = new WeakMap<ClusterResources, NetworkResult>();

/** A call is allowed when the caller may call out to the callee and the callee may be called by the caller; worked out once per resources object. */
export function evaluateNetwork(r: ClusterResources): NetworkResult {
  const cached = results.get(r);
  if (cached) return cached;
  const result = evaluated(r);
  results.set(r, result);
  return result;
}

function evaluated(r: ClusterResources): NetworkResult {
  const net = networkOf(r), { classes, enforcement } = net, e = evaluatorOf(net);
  const selected = selectionOf(net.entries, classes);
  // A person still needs to find the policies the settings do not enforce, so they are named among those that select.
  // The enforced entries are among the listed ones, so the same count means the same entries.
  const listed = selectedByMap(net.listed.length === net.entries.length ? selected : selectionOf(net.listed, classes));
  // Settings that enforce nothing restrict no side, let nothing through by a policy and refuse nothing.
  if (enforcement.mode === 'off') {
    return {
      covered: new Map(),
      edges: [],
      anyPeer: [],
      anyCaller: new Map(),
      allowAll: new Set(),
      partlyRestricted: new Set(),
      selectedBy: listed,
      refusedBy: new Map(),
      cannotTell: new Map(),
      mayBeRestricted: new Map(),
      refusesEvery: new Map(),
      allRestrictedByMode: false,
      restrictedByMode: new Set(),
      protocols: new Map(),
    };
  }

  const edges: NetworkEdge[] = [], anyPeer: AnyPeerRule[] = [], everyPeerDenies: AnyPeerRule[] = [], pairs = new PairSet<PodClass>(), allowAll = new Set<string>();
  const refusedBy = new Map<string, PolicyRef[]>(), cannotTell = new Map<string, Map<string, CannotTell & { readonly side: Side }>>();
  const noteCannotTell = (workload: string, side: Side, c: CannotTell) => {
    const own = cannotTell.get(workload) ?? new Map<string, CannotTell & { readonly side: Side }>();
    own.set(JSON.stringify([side, c.policy?.kind, c.policy?.namespace, c.policy?.name, c.reason]), { ...c, side });
    cannotTell.set(workload, own);
  };
  const mayBeRestricted = new Map<string, Side[]>();
  const mayRestrict = (workload: string, side: Side) => {
    const own = mayBeRestricted.get(workload) ?? [];
    if (!own.includes(side)) mayBeRestricted.set(workload, [...own, side].sort((a, b) => SIDES.indexOf(a) - SIDES.indexOf(b)));
  };
  // An entry that may select a side no entry restricts for certain may restrict it, whatever its peers name, so the side
  // says why even where no call of it is judged.
  for (const side of SIDES) for (const s of selected[side].values()) {
    if (restrictingEntries(s).length || enforcement.mode === 'always') continue;
    for (const entry of s.unsure) {
      if (!entry.defaultDeny) continue;
      noteCannotTell(s.self.workloadId, side, { policy: entry.policy, reason: entry.why ?? '' });
      mayRestrict(s.self.workloadId, side);
    }
  }
  // Mode always may restrict a pod on its node's network through the host firewall, which netatlas does not evaluate,
  // so both its sides say why even where no call of it is judged.
  for (const c of classes) {
    if (modeRestricts(enforcement, c) !== 'cannot-tell') continue;
    for (const side of SIDES) {
      noteCannotTell(c.workloadId, side, { reason: REASON.hostAlways(classText(c)) });
      mayRestrict(c.workloadId, side);
    }
  }
  // Candidate pairs come from the entries' peers, so the cost is rules x classes, not classes squared. An entry that may
  // select the class names its pairs too, so that each is drawn as a call netatlas cannot tell.
  for (const side of SIDES) for (const { self, entries, unsure } of selected[side].values()) for (const entry of [...entries, ...unsure]) {
    const sure = entries.includes(entry);
    if (!sure) {
      for (const c of classes) if (entry.peer({ class: c }) !== 'no') pairs.add(side === 'ingress' ? [c, self] : [self, c]);
      continue;
    }
    if (entry.outside.some(isEveryPeer)) {
      // Calls out may go to any pod, so a named port stays a name; calls in resolve it on self. A rule of ICMP types
      // alone opens no port, so it is no mark of a port open to anything.
      const ports = entry.ports(side === 'ingress' ? self : EACH_DESTINATION);
      if (entry.action === 'allow' && !isEmpty(ports)) anyPeer.push({ workload: self.workloadId, side, ports, via: [entry.policy] });
      // A deny wins over every allow, so one of every peer refuses its ports to each caller, or callee, whatever else
      // the side lets through.
      if (entry.action === 'deny' && !isEmpty(ports)) {
        refusedBy.set(self.workloadId, uniqueRefs([...(refusedBy.get(self.workloadId) ?? []), entry.policy]));
        everyPeerDenies.push({ workload: self.workloadId, side, ports, via: [entry.policy] });
      }
      continue;
    }
    if (entry.action === 'allow') {
      // The ports the rule opens to an address; on a call out a port name has no pod to resolve on.
      const ports = entry.ports(side === 'ingress' ? self : 'address');
      if (allowsEverything(entry, ports)) allowAll.add(self.workloadId);
    }
    for (const c of classes) {
      // A peer that may hold is asked too, so that a call a rule netatlas did not evaluate may decide is drawn as unsure
      // instead of reading as refused.
      const onPeer = entry.peer({ class: c });
      if (onPeer === 'no') continue;
      pairs.add(side === 'ingress' ? [c, self] : [self, c]);
    }
  }
  // Unread settings may enforce anything or nothing, so no call with no port is listed as allowed.
  const protocols = enforcement.mode === 'unknown' ? new Map<string, readonly ProtocolRule[]>() : protocolRules(net, e, selected);

  // The lines to the Internet: what each side's rules open to addresses, after its denies. A rule of every peer is a
  // mark, not a line; one that may select the class draws a line netatlas cannot tell.
  for (const side of SIDES) for (const { self, entries, unsure } of selected[side].values()) {
    const named = (x: Entry, why: string | undefined): NamedRule[] => {
      // A port name resolves only on a pod, so a rule left with no port allows nothing and draws no line.
      const ports = x.ports(side === 'ingress' ? self : 'address');
      if (isEmpty(ports)) return [];
      return x.outside
        .filter((o) => x.action === 'deny' || drawsLine(o))
        .map((o) => ({
          block: o.block,
          ports,
          via: x.policy,
          text: o.text,
          ...(x.action === 'deny' && { deny: true as const }),
          ...(o.names && { names: o.names }),
          ...((o.cannotTell ?? why) !== undefined && { cannotTell: o.cannotTell ?? why }),
        }));
    };
    const rules = [...entries.flatMap((x) => named(x, undefined)), ...unsure.flatMap((x) => named(x, x.why ?? ''))];
    const partly = partlyDenying(rules);
    if (partly.length) refusedBy.set(self.workloadId, uniqueRefs([...(refusedBy.get(self.workloadId) ?? []), ...partly]));
    for (const rule of allowedAfterDenies(rules)) {
      const outside = { peer: rule.text, via: rule.via ? [rule.via] : [], ports: rule.ports, ...(rule.cannotTell !== undefined && { reason: rule.cannotTell }) };
      edges.push(side === 'ingress' ? { from: OUTSIDE, to: self.workloadId, ...outside } : { from: self.workloadId, to: OUTSIDE, ...outside });
    }
  }

  const note = (workload: string, side: Side, v: SideVerdict) => {
    if (v.refusedBy.length) refusedBy.set(workload, uniqueRefs([...(refusedBy.get(workload) ?? []), ...v.refusedBy]));
    for (const c of v.cannotTell) noteCannotTell(workload, side, c);
  };
  for (const [a, b] of pairs) {
    if (a.workloadId === b.workloadId) continue;
    // Allowed only when a may call out to b and b may be called by a; named ports resolve against b.
    const out = e.egress(a, b), inn = e.ingress(b, a), { sure, maybe, via, someRequests, reasons } = joinSides(out, inn);
    if (!isEmpty(sure)) edges.push({ from: a.workloadId, to: b.workloadId, ports: sure, via, ...(!isEmpty(intersect(someRequests, sure)) && { someRequests: true as const }) });
    const reason = reasons.filter(Boolean).join('; ');
    if (!isEmpty(maybe) && reason) {
      edges.push({ from: a.workloadId, to: b.workloadId, ports: maybe, via: unsureVia(out, inn), reason, ...(!isEmpty(intersect(someRequests, maybe)) && { someRequests: true as const }) });
    }
    note(a.workloadId, 'egress', out);
    note(b.workloadId, 'ingress', inn);
  }

  return {
    covered: coveredMap(selected),
    edges: mergeEdges(edges),
    anyPeer: mergeAnyPeer(anyPeer),
    anyCaller: anyCallerPolicies(anyPeer),
    allowAll,
    partlyRestricted: partlyRestricted(classes, selected),
    selectedBy: listed,
    refusedBy: byWorkload(refusedBy),
    cannotTell: byWorkload(new Map([...cannotTell].map(([w, own]) => [w, [...own.values()]]))),
    mayBeRestricted: byWorkload(mayBeRestricted),
    refusesEvery: refusingEvery(everyPeerDenies),
    allRestrictedByMode: enforcement.mode === 'always',
    restrictedByMode: new Set([...Map.groupBy(classes, (c) => c.workloadId)].filter(([, own]) => own.every((c) => modeRestricts(enforcement, c) === 'yes')).map(([w]) => w)),
    protocols: byWorkload(protocols),
  };
}

/** How the panel names every peer, in this cluster or outside it, as the line of a rule with no peer. */
export const ANY_PEER_TEXT = 'Anything, in this cluster or outside it';

/**
 * Whether a rule takes a protocol with no port: one that names it, or one of every port of every protocol. "If no layer 4
 * policy is specified for an endpoint, the endpoint is allowed to send and receive on all layer 4 ports and protocols
 * including ICMP" (Cilium's layer 4 page), so an allow or a deny with peers and no port takes ICMP too.
 */
const takesProtocol = (entry: Entry, text: string, dst: PodClass | 'address'): boolean =>
  !!entry.protocols?.includes(text) || (!entry.protocols?.length && entry.ports(dst) === ALL);

/**
 * What each workload's rules let through that has no port, such as ICMP types, by side and peer, in the order of the
 * rules. A row is listed plainly only where Cilium lets it through for certain: the rule holds, no deny on the side holds
 * for it, and the peer's own side of the call is open or allows the same, with no deny there that holds for it. Cilium
 * refuses ICMP on a side a rule restricts unless a rule there allows it ("If any layer 4 policy is specified, then ICMP
 * will be blocked", its layer 4 page), and a deny wins over every allow. A row a deny or the peer's side may refuse is listed with why; one either refuses for
 * certain is left out.
 */
function protocolRules(net: Network, e: NetworkEvaluator, selected: Readonly<Record<Side, ReadonlyMap<string, Selected>>>): Map<string, ProtocolRule[]> {
  const result = new Map<string, Map<string, ProtocolRule>>();
  const add = (workload: string, rule: ProtocolRule) => {
    const own = result.get(workload) ?? new Map<string, ProtocolRule>();
    if (!own.has(JSON.stringify([rule.side, rule.peer, rule.text]))) own.set(JSON.stringify([rule.side, rule.peer, rule.text]), rule);
    result.set(workload, own);
  };
  /** Why a deny of self's side may take `text` from `peer`; null where one takes it for certain, undefined where none may. */
  const denied = (side: Side, self: PodClass, peer: Peer, text: string, dst: PodClass | 'address', everyPeerOnly: boolean): string | null | undefined => {
    let why: string | undefined;
    for (const d of net.tiersFor(side, self).flatMap((t) => t.entries)) {
      if (d.action !== 'deny' || (everyPeerOnly && !d.outside.some(isEveryPeer)) || !takesProtocol(d, text, dst)) continue;
      const subject = d.subject(self), onPeer = everyPeerOnly ? 'yes' : d.peer(peer);
      if (subject === 'no' || onPeer === 'no') continue;
      if (subject === 'yes' && onPeer === 'yes') return null;
      why ??= whyMayHold(d, subject, onPeer, peer);
    }
    return why;
  };
  /** Why the peer's own side may refuse `text` toward self; null where it refuses it for certain, undefined where it lets it through. */
  const peerSide = (side: Side, self: PodClass, c: PodClass, text: string): string | null | undefined => {
    const other: Side = side === 'ingress' ? 'egress' : 'ingress';
    const dst = other === 'ingress' ? c : self;
    // A deny on the peer's side wins over every allow, also where that side is open: the usual cluster-wide deny has
    // default deny off.
    const byDeny = denied(other, c, { class: self }, text, dst, false);
    if (byDeny === null) return null;
    const v = other === 'egress' ? e.egress(c, self) : e.ingress(c, self);
    // An open side passes only what it may restrict as maybe, and every maybe comes with its reasons.
    if (!v.restricted) return byDeny ?? (isEmpty(v.maybe) ? undefined : v.cannotTell.map((c) => c.reason).join('; '));
    let why: string | undefined;
    for (const x of net.tiersFor(other, c).flatMap((t) => t.entries)) {
      if (x.action !== 'allow' || !takesProtocol(x, text, dst)) continue;
      const subject = x.subject(c), onPeer = x.peer({ class: self });
      if (subject === 'no' || onPeer === 'no') continue;
      if (subject === 'yes' && onPeer === 'yes') return byDeny;
      // The peer's rule may name self through a reason that names self, as a pod on its node's network.
      why ??= whyMayHold(x, subject, onPeer, { class: self });
    }
    return why === undefined ? null : (byDeny ?? why);
  };
  for (const side of SIDES) for (const { self, entries } of selected[side].values()) for (const entry of entries) {
    if (entry.action !== 'allow' || !entry.protocols?.length) continue;
    const everyPeer = entry.outside.some(isEveryPeer);
    const peers = everyPeer ? [null] : net.classes.filter((c) => entry.peer({ class: c }) === 'yes');
    for (const c of peers) for (const text of entry.protocols) {
      const dst: PodClass | 'address' = side === 'ingress' ? self : (c ?? 'address');
      const byDeny = denied(side, self, c ? { class: c } : { outside: true }, text, dst, c === null);
      if (byDeny === null) continue;
      const byPeer = c === null ? undefined : peerSide(side, self, c, text);
      if (byPeer === null) continue;
      const why = byDeny ?? byPeer;
      add(self.workloadId, { side, peer: c ? classText(c) : ANY_PEER_TEXT, text, ...(why !== undefined && { cannotTell: why }) });
    }
  }
  return new Map([...result].map(([w, own]) => [w, [...own.values()]]));
}

/**
 * Whether a rule with peers lets everything through: every pod of every namespace, on any ports, since that opens the
 * ports to every caller in the cluster; or every address of a family (prefix 0, an except or not) on every port. On some
 * ports only, an address block of every address is drawn as the Internet's line with those ports, so the panel lists it
 * and it still restricts.
 */
const allowsEverything = (entry: Entry, ports: PortSet): boolean =>
  !!entry.everyPod || (ports === ALL && entry.outside.some((o) => o.block !== null && isEveryAddress(o.block.cidr)));

/** Sorted by workload, so that the order is the same whatever order the policies came in. */
const byWorkload = <V>(m: ReadonlyMap<string, V>): Map<string, V> => new Map([...m].sort(([a], [b]) => compareText(a, b)));

function coveredMap(selected: Readonly<Record<Side, ReadonlyMap<string, Selected>>>): NetworkResult['covered'] {
  const sides = new Map<string, { ingress: PolicyRef[]; egress: PolicyRef[] }>();
  for (const side of SIDES) for (const s of selected[side].values()) {
    const policies = restrictingEntries(s).map((x) => x.policy);
    if (!policies.length) continue;
    const entry = sides.get(s.self.workloadId) ?? { ingress: [], egress: [] };
    entry[side].push(...policies);
    sides.set(s.self.workloadId, entry);
  }
  return byWorkload(new Map([...sides].map(([w, s]) => [w, { ingress: uniqueRefs(s.ingress), egress: uniqueRefs(s.egress) }] as const)));
}

function selectedByMap(selected: Readonly<Record<Side, ReadonlyMap<string, Selected>>>): Map<string, readonly PolicyRef[]> {
  const policies = new Map<string, PolicyRef[]>();
  for (const side of SIDES) for (const { self, entries, unsure } of selected[side].values()) {
    policies.set(self.workloadId, [...(policies.get(self.workloadId) ?? []), ...[...entries, ...unsure].map((x) => x.policy)]);
  }
  return byWorkload(new Map([...policies].map(([w, refs]) => [w, uniqueRefs(refs)])));
}

/**
 * The workloads whose pods are not restricted alike: a side that policies restrict for some of its pods (a pod group
 * whose labels match) is left unrestricted for others, as when a rollout changed the label a policy selects.
 */
function partlyRestricted(classes: readonly PodClass[], selected: Readonly<Record<Side, ReadonlyMap<string, Selected>>>): ReadonlySet<string> {
  const isRestricted = (side: Side, c: PodClass) => restrictingEntries(selected[side].get(c.id)).length > 0;
  const partly = new Set<string>();
  for (const [workload, own] of Map.groupBy(classes, (c) => c.workloadId)) {
    if (SIDES.some((side) => own.some((c) => isRestricted(side, c)) && own.some((c) => !isRestricted(side, c)))) partly.add(workload);
  }
  return partly;
}

/** Ordered pairs of classes, each once. */
class PairSet<T extends { readonly id: string }> implements Iterable<readonly [T, T]> {
  private readonly pairs = new Map<string, readonly [T, T]>();
  add(pair: readonly [T, T]) {
    this.pairs.set(JSON.stringify([pair[0].id, pair[1].id]), pair);
  }
  [Symbol.iterator]() {
    return this.pairs.values();
  }
}

/**
 * The policies to name for each workload whose ingress rules with no peers cover every port: those that do so alone when
 * any does; otherwise those whose rules together do, leaving out, in name order, each one the rest cover without it. A
 * policy that lets any caller in on some ports only is not named where it changes nothing, since changing it would not
 * close the workload.
 */
function anyCallerPolicies(marks: readonly AnyPeerRule[]): Map<string, readonly PolicyRef[]> {
  // One entry per workload and policy, its ports joined across its rules and the workload's pods.
  const perPolicy = merge(
    marks.filter((m) => m.side === 'ingress'),
    (m) => [m.workload, ...m.via.flatMap((r) => [r.namespace, r.name])],
  );
  const covers = (list: readonly AnyPeerRule[]) => list.reduce<PortSet>((ports, m) => union(ports, m.ports), NONE) === ALL;
  const result = new Map<string, readonly PolicyRef[]>();
  for (const [workload, list] of Map.groupBy(perPolicy, (m) => m.workload)) {
    if (!covers(list)) continue;
    const alone = list.filter((m) => m.ports === ALL);
    let named = alone.length ? alone : list;
    if (!alone.length) for (const m of list) if (covers(named.filter((n) => n !== m))) named = named.filter((n) => n !== m);
    result.set(workload, uniqueRefs(named.flatMap((m) => m.via)));
  }
  return result;
}

/** The denies of every peer whose ports together cover every port of a side, by workload. */
function refusingEvery(denies: readonly AnyPeerRule[]): NetworkResult['refusesEvery'] {
  const result = new Map<string, Record<Side, PolicyRef[]>>();
  for (const [key, list] of Map.groupBy(denies, (d) => JSON.stringify([d.workload, d.side]))) {
    const [workload, side] = JSON.parse(key) as [string, Side];
    if (list.reduce<PortSet>((ports, d) => union(ports, d.ports), NONE) !== ALL) continue;
    const own = result.get(workload) ?? { ingress: [], egress: [] };
    own[side] = uniqueRefs(list.flatMap((d) => d.via));
    result.set(workload, own);
  }
  return byWorkload(result);
}

/** Groups by `keyOf` (a list of strings, which also gives the order), joining ports by union and policies once each. */
function merge<T extends { readonly ports: PortSet; readonly via: readonly PolicyRef[] }>(
  items: readonly T[],
  keyOf: (t: T) => readonly string[],
  join: (a: T, b: T) => Partial<T> = () => ({}),
): T[] {
  const byKey = new Map<string, { key: readonly string[]; item: T }>();
  for (const t of items) {
    const key = keyOf(t), k = JSON.stringify(key), seen = byKey.get(k);
    byKey.set(k, { key, item: seen ? { ...seen.item, ports: union(seen.item.ports, t.ports), via: [...seen.item.via, ...t.via], ...join(seen.item, t) } : t });
  }
  const order = (a: readonly string[], b: readonly string[]) => a.reduce((d, x, i) => d || compareText(x, b[i] ?? ''), 0);
  return [...byKey.values()].sort((a, b) => order(a.key, b.key)).map(({ item }) => ({ ...item, via: uniqueRefs(item.via) }));
}

/**
 * The policies an unsure edge stands for: those whose rules netatlas cannot tell, or, where only the settings make it
 * unsure, those that restrict either side.
 */
function unsureVia(out: SideVerdict, inn: SideVerdict): readonly PolicyRef[] {
  const named = [...out.cannotTell, ...inn.cannotTell].flatMap((c) => (c.policy ? [c.policy] : []));
  return uniqueRefs(named.length ? named : [...out.restrictedBy, ...inn.restrictedBy]);
}

/**
 * One edge per (from, to, peer, reason), sorted by from, to, peer and reason, so a sure edge never merges with an unsure
 * one; only some requests pass where they do on any of its parts.
 */
const mergeEdges = (edges: readonly NetworkEdge[]) =>
  merge(
    edges,
    (e) => [e.from, e.to, e.peer ?? '', e.reason ?? ''],
    (a, b): Partial<NetworkEdge> => (a.someRequests || b.someRequests ? { someRequests: true } : {}),
  );

/**
 * One mark per (workload, side, kind of policy), sorted by workload, side and kind: each mark is one rule's, so its via
 * holds one kind, and the panel lists each kind's rules as a line of that kind.
 */
const mergeAnyPeer = (marks: readonly AnyPeerRule[]) => merge(marks, (m) => [m.workload, m.side, ...m.via.map((v) => v.kind)]);
