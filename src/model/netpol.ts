import { blockAdmits } from './cidr';
import { ciliumAgent, enforcementOf, labelViewReason, labelViewsOf, matchesCilium, rangeOn, REASON, SETTINGS_REASON } from './cilium';
import { classText, refOf, type PodClass } from './classes';
import { allHold, ANY_ADDRESS, anyHolds, cidrText, NAMESPACE_NAME, type Entry, type Holds, type Peer as CallPeer, type Side } from './network-entry';
import { NONE, portsOfRule } from './ports';
import { isEmptySelector, matchesSelector } from './selectors';
import type { ClusterResources, LabelSelector, NetworkPolicySpec, Peer, PolicyRule } from './types';

// Outbound and Kubescape's calls name address blocks and namespaces as the translations do.
export { cidrText, NAMESPACE_NAME } from './network-entry';

/**
 * The sides a policy restricts. Kubernetes defaults an absent or empty policyTypes to Ingress, plus
 * Egress when the policy has at least one egress rule (networking/v1 SetDefaults_NetworkPolicy), so
 * `egress: []` alone restricts nothing out.
 */
export function policyTypesOf(spec: NetworkPolicySpec): readonly ('Ingress' | 'Egress')[] {
  if (spec.policyTypes?.length) return spec.policyTypes;
  return ['Ingress', ...(spec.egress?.length ? ['Egress' as const] : [])];
}

const SIDES: readonly { readonly side: Side; readonly type: 'Ingress' | 'Egress' }[] = [
  { side: 'ingress', type: 'Ingress' },
  { side: 'egress', type: 'Egress' },
];

const peersOf = (side: Side, rule: PolicyRule) => (side === 'ingress' ? rule.from : rule.to) ?? [];

/**
 * Whether a peer names every pod of every namespace. An empty namespaceSelector alone is every namespace; an empty
 * podSelector alone is only the policy's own namespace.
 */
const isEveryPod = (peer: Peer) =>
  !peer.ipBlock && !!peer.namespaceSelector && isEmptySelector(peer.namespaceSelector) && (!peer.podSelector || isEmptySelector(peer.podSelector));

/**
 * Each NetworkPolicy as entries of the network layer: one allow entry with default deny for each rule of each side the
 * policy restricts, in the order of the policies and their rules. NetworkPolicies only allow. Where Cilium enforces
 * them, it matches their pod selectors against what its own selectors see of a pod, and sees a pod on the host network
 * as its node, which no NetworkPolicy selects; there an entry is unsure where netatlas does not know Cilium's label
 * filter, or whether Cilium runs.
 */
export function netpolEntries(r: ClusterResources): Entry[] {
  const nsLabels = new Map(r.namespaces.map((n) => [n.name, n.labels]));
  const yes = (b: boolean): Holds => (b ? 'yes' : 'no');
  const agent = ciliumAgent(r);
  const viewOf = agent === 'none' ? undefined : labelViewsOf(r);
  const podsMatch = (sel: LabelSelector, c: PodClass): Holds => (viewOf ? matchesCilium(sel, viewOf(c)) : yes(matchesSelector(sel, c.labels)));
  const onHostNetwork: Holds = agent === 'runs' ? 'no' : agent === 'unknown' ? 'cannot-tell' : 'yes';
  // Where netatlas cannot tell how Cilium enforces, the reason is the one the enforcement gives: settings it cannot read,
  // no agent found, or DaemonSets it may not read. Such settings may ignore NetworkPolicies, or refuse in mode always
  // what no Cilium policy allows, so not even an address range a rule names is certain; a Cilium policy's own allow is.
  const enforcement = enforcementOf(r);
  const unsureEnforcement = enforcement.mode === 'unknown' ? (enforcement.reason ?? SETTINGS_REASON) : undefined;
  const why = agent === 'none' ? undefined : (labelViewReason(r) ?? (agent === 'unknown' ? unsureEnforcement : undefined));
  const range = rangeOn(r);
  // A peer without namespaceSelector means the policy's own namespace; an ipBlock selects no pod, only, where Cilium's
  // address rules match nodes, a pod on a node's network. Cilium keeps every namespace label, so a namespace reads the
  // same under any label filter. Cilium sees a peer on the host network as its node, which no pod or namespace selector
  // stands for.
  const selects = (peer: Peer, policyNs: string, c: PodClass): Holds => {
    if (peer.ipBlock) return range(c);
    // Kubernetes gives every namespace its name as a label, which a role that may not read Namespaces still knows.
    const inNamespace = peer.namespaceSelector ? matchesSelector(peer.namespaceSelector, { ...nsLabels.get(c.namespace), [NAMESPACE_NAME]: c.namespace }) : c.namespace === policyNs;
    if (!inNamespace) return 'no';
    return allHold([c.hostNetwork ? onHostNetwork : 'yes', peer.podSelector ? podsMatch(peer.podSelector, c) : 'yes']);
  };

  return r.networkPolicies.flatMap((p) => {
    const policy = refOf(p), ns = p.metadata.namespace, types = policyTypesOf(p.spec);
    const subject = (c: PodClass): Holds => (c.namespace === ns ? allHold([c.hostNetwork ? onHostNetwork : 'yes', podsMatch(p.spec.podSelector, c)]) : 'no');
    const base = { policy, action: 'allow', defaultDeny: true, order: 0, subject, someRequests: false, ...(why !== undefined && { why }) } as const;
    return SIDES.filter(({ type }) => types.includes(type)).flatMap(({ side }): Entry[] => {
      const rules = p.spec[side] ?? [];
      // A side the policy restricts with no rule lets nothing through, so its one entry matches no peer.
      if (!rules.length) return [{ ...base, side, peer: () => 'no', ports: () => NONE, outside: [] }];
      return rules.map((rule): Entry => {
        const peers = peersOf(side, rule);
        const peer = (x: CallPeer): Holds => {
          // A rule with no peers, or an empty list of them, matches every peer.
          if (!peers.length) return 'yes';
          if ('class' in x) return anyHolds(peers.map((q) => selects(q, ns, x.class)));
          if ('address' in x) return yes(peers.some((q) => !!q.ipBlock && blockAdmits(q.ipBlock, x.address)));
          // The map draws a line to the Internet node for every address block a rule names.
          return yes(peers.some((q) => !!q.ipBlock));
        };
        // Where an address range may be the node of a caller on its network, the caller is the reason.
        const whyOf = (x: CallPeer) => ('class' in x && peers.some((q) => !!q.ipBlock) && range(x.class) === 'cannot-tell' ? REASON.hostNetwork(classText(x.class)) : undefined);
        return {
          ...base,
          side,
          peer,
          whyOf,
          // An address has no container ports, so a port name stays unresolved there and opens nothing.
          ports: (dst) => portsOfRule(rule.ports, dst === 'address' ? undefined : dst),
          outside: peers.length
            ? peers.flatMap((q) => (q.ipBlock ? [{ block: q.ipBlock, text: cidrText(q.ipBlock), ...(unsureEnforcement !== undefined && { cannotTell: unsureEnforcement }) }] : []))
            : [ANY_ADDRESS],
          ...(peers.some(isEveryPod) && { everyPod: true as const }),
        };
      });
    });
  });
}
