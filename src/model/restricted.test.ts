import { describe, expect, it } from 'vitest';
import { CILIUM, cnp, validated, withCilium, withNodeAgent, withSettings } from './fixtures/cilium';
import { app } from './fixtures/shop';
import { clusterGraph } from './graph';
import { restrictedState } from './restricted';
import type { CiliumEgressRule, CiliumIngressRule, CiliumRule, ClusterResources, PolicyRef } from './types';

const POLICY: PolicyRef = { kind: 'NetworkPolicy', namespace: 'shop', name: 'cart-allow' };
/** Policies restrict calls in and out, and no rule lets any caller in or lets it call anything on some port. */
const BOTH_WAYS = { open: false, restrictedBy: { ingress: [POLICY], egress: [POLICY] }, anyCaller: [], anyPeer: [], cannotTell: [] };

describe('restrictedState', () => {
  // Green says only what the policies do, so a known critical or high vulnerability takes it away.
  it('is restricted when policies restrict both ways with nothing loose, and vulnerable when it has a known vulnerability', () => {
    expect([restrictedState(BOTH_WAYS, false), restrictedState(BOTH_WAYS, true)]).toStrictEqual(['restricted', 'vulnerable']);
  });

  // A workload whose policies cannot be read restricts neither side as far as netatlas knows, so it is never green.
  it('is restricted in part when a side is not restricted or a rule leaves a port to anyone, and open when anyone may call it', () => {
    expect([
      restrictedState({ ...BOTH_WAYS, restrictedBy: { ingress: [POLICY], egress: [] } }, false),
      restrictedState({ ...BOTH_WAYS, anyPeer: [{ side: 'egress', ports: 'UDP 53' }] }, false),
      restrictedState({ ...BOTH_WAYS, anyCaller: [POLICY] }, false),
      restrictedState({ ...BOTH_WAYS, open: true }, false),
      restrictedState({ ...BOTH_WAYS, restrictedBy: { ingress: [], egress: [] } }, false),
    ]).toStrictEqual(['part', 'part', 'part', 'open', 'part']);
  });
});

describe('restrictedState in a cluster that runs Cilium', () => {
  const recommender = 'shop/Deployment/recommender';
  const cart = 'shop/Deployment/cart';
  const tcpPort = (port: number) => ({ ports: [{ port: String(port), protocol: 'TCP' }] });
  /** The state of a workload of `r`, with no known vulnerability, as the map gives it. */
  const stateOf = (r: ClusterResources, id: string) => {
    const g = clusterGraph(r);
    const w = g.namespaces.flatMap((n) => n.workloads).find((x) => x.id === id);
    if (!w) throw new Error(`no workload ${id}`);
    return restrictedState(w, false, g.unreadable);
  };
  /** recommender's calls out restricted by a Cilium rule to kube-dns on port 53, every protocol. */
  const TO_KUBE_DNS: CiliumEgressRule = {
    toEndpoints: [{ matchLabels: { 'k8s:io.kubernetes.pod.namespace': 'kube-system', 'k8s-app': 'kube-dns' } }],
    toPorts: [{ ports: [{ port: '53', protocol: 'ANY' }] }],
  };
  const FROM_CLIENT: CiliumIngressRule = { fromEndpoints: [app('client')], toPorts: [tcpPort(8080)] };
  /**
   * The Cilium cluster with one Cilium policy on recommender: these rules on its calls in, and its calls out to kube-dns
   * only. Cilium marked it valid: netatlas does not repeat Cilium's checks of rules on requests.
   */
  const recommenderWith = (calls: Pick<CiliumRule, 'ingress' | 'ingressDeny' | 'enableDefaultDeny'>) =>
    withCilium(CILIUM, validated(cnp('shop', 'recommender-both', { spec: { endpointSelector: app('recommender'), ...calls, egress: [TO_KUBE_DNS] } })));
  /** The Cilium cluster with no AuthorizationPolicy, so that Istio decides nothing about who may call cart, whatever Cilium's mode. */
  const noIstio: ClusterResources = { ...CILIUM, authorizationPolicies: [] };

  it('is restricted when Cilium policies alone restrict both ways with nothing loose', () => {
    expect(stateOf(recommenderWith({ ingress: [FROM_CLIENT] }), recommender)).toBe('restricted');
  });

  // Rules on requests narrow what the line lets through, never widen it, so they keep the green.
  it('is restricted in part when netatlas cannot tell what a rule on its sides allows, and restricted when HTTP rules decide the requests', () => {
    const authenticated = recommenderWith({ ingress: [{ ...FROM_CLIENT, authentication: { mode: 'required' } }] });
    const http = recommenderWith({ ingress: [{ fromEndpoints: [app('client')], toPorts: [{ ...tcpPort(8080), rules: { http: [{ method: 'GET', path: '/' }] } }] }] });
    expect([stateOf(authenticated, recommender), stateOf(http, recommender)]).toStrictEqual(['part', 'restricted']);
  });

  it('is open when a Cilium rule lets every caller in', () => {
    expect(stateOf(recommenderWith({ ingress: [{ fromEntities: ['all'] }] }), recommender)).toBe('open');
  });

  // A rule with default deny off for calls in restricts no caller, so its calls in are open; the same rule with default
  // deny left on lets only client in.
  it('is open when only a rule with default deny off selects its calls in, and restricted when the same rule leaves default deny on', () => {
    expect([stateOf(recommenderWith({ enableDefaultDeny: { ingress: false }, ingress: [FROM_CLIENT] }), recommender), stateOf(recommenderWith({ ingress: [FROM_CLIENT] }), recommender)]).toStrictEqual([
      'open',
      'restricted',
    ]);
  });

  // Unread settings may enforce nothing; in mode never Cilium enforces nothing, so cart is open.
  it("is restricted in part while netatlas cannot read Cilium's settings, and open when Cilium never enforces", () => {
    expect([stateOf(noIstio, cart), stateOf(withSettings(noIstio, { state: 'forbidden' }), cart), stateOf(withSettings(noIstio, { mode: 'never' }), cart)]).toStrictEqual([
      'restricted',
      'part',
      'open',
    ]);
  });

  // A deny with no allow puts the side in default deny, so every caller is refused.
  it('is restricted when a deny alone restricts its calls in and its calls out are restricted', () => {
    expect(stateOf(recommenderWith({ ingressDeny: [{ fromEndpoints: [app('frontend')] }] }), recommender)).toBe('restricted');
  });

  // In mode always Cilium refuses every call no policy allows, so a workload no policy selects lets nothing through.
  it('is restricted for a workload no policy selects when Cilium always enforces, and open in its default mode', () => {
    expect([stateOf(withSettings(CILIUM, { mode: 'always' }), recommender), stateOf(CILIUM, recommender)]).toStrictEqual(['restricted', 'open']);
  });

  // A pod on its node's network has the node's identity, on which Cilium enforces nothing while the host firewall is off,
  // whatever the mode (pkg/policy/repository.go:398-400 at v1.20.5); with the firewall on netatlas cannot tell.
  it("is open for a workload on its node's network in Cilium's mode always while the host firewall is off, and restricted in part while it is on", () => {
    const always = withSettings(withNodeAgent(CILIUM), { mode: 'always' });
    const nodeAgent = 'shop/Deployment/node-agent';
    expect([stateOf(always, nodeAgent), stateOf(withSettings(always, { hostFirewall: true }), nodeAgent)]).toStrictEqual(['open', 'part']);
  });

  // The green also rests on the Cilium policies, which netatlas must read.
  it.each<['ciliumnetworkpolicies' | 'ciliumclusterwidenetworkpolicies']>([['ciliumnetworkpolicies'], ['ciliumclusterwidenetworkpolicies']])(
    'is restricted in part while netatlas may not read %s',
    (kind) => {
      expect(restrictedState(BOTH_WAYS, false, [kind])).toBe('part');
    },
  );
});
