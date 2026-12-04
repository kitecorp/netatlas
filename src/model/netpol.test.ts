import { describe, expect, it } from 'vitest';
import { NO_AGENT_REASON } from './cilium';
import { podClasses, type PodClass } from './classes';
import { CILIUM, classIn, cnp, hostNetworkClassIn, validated, withCilium, withDaemonSetsForbidden, withDb, withHostNetwork, withNodeAgent, withSettings } from './fixtures/cilium';
import { networkPolicy, SHOP, withPolicies } from './fixtures/shop';
import { evaluateNetwork, networkEvaluator, type AddressRule, type AnyPeerRule, type SideVerdict } from './network';
import { formatPorts } from './ports';
import type { ClusterResources, NetworkPolicyObject, NetworkPolicySpec, PolicyRef } from './types';

const gateway = 'ingress/Deployment/gateway';
const frontend = 'shop/Deployment/frontend';
const cart = 'shop/Deployment/cart';
const recommender = 'shop/Deployment/recommender';
const api = 'payments/Deployment/api';
const postgres = 'payments/Deployment/postgres';
const coredns = 'kube-system/Deployment/coredns';

const ref = (namespace: string, name: string): PolicyRef => ({ kind: 'NetworkPolicy', namespace, name });

const policy = (name: string): NetworkPolicyObject => {
  const p = SHOP.networkPolicies.find((x) => x.metadata.name === name);
  if (!p) throw new Error(`SHOP has no NetworkPolicy ${name}`);
  return p;
};

/** SHOP's policy `name` with its spec changed by `change`. */
const changed = (name: string, change: (spec: NetworkPolicySpec) => NetworkPolicySpec): NetworkPolicyObject => {
  const p = policy(name);
  return { ...p, spec: change(p.spec) };
};

const rows = (r: ClusterResources) =>
  evaluateNetwork(r).edges.map((e) => [e.from, e.to, formatPorts(e.ports), e.peer ?? '', e.via.map((v) => v.name).join(',')]);

it('allows exactly the calls both sides allow in the shop cluster', () => expect(evaluateNetwork(SHOP).edges.map((e) => [e.from, e.to, formatPorts(e.ports), e.peer ?? '', e.via.map((v) => v.name).join(',')])).toEqual([
  [gateway, coredns, 'UDP 53, TCP 53', '', 'gateway-allow'], [gateway, frontend, 'TCP 8080', '', 'frontend-allow,gateway-allow'],
  ['outside', gateway, 'TCP 443', '0.0.0.0/0', 'gateway-allow'], [api, coredns, 'UDP 53, TCP 53', '', 'api-allow'],
  [api, postgres, 'TCP 5432', '', 'api-allow,postgres-allow'], [cart, coredns, 'UDP 53, TCP 53', '', 'cart-allow'],
  [cart, api, 'TCP 8443', '', 'api-allow,cart-allow'], [frontend, coredns, 'UDP 53, TCP 53', '', 'frontend-allow'],
  [frontend, cart, 'TCP 8080', '', 'cart-allow,frontend-allow'], [recommender, postgres, 'TCP 5432', '', 'postgres-allow'],
]));

// Kubernetes gives every namespace the label kubernetes.io/metadata.name, its name, so a namespaceSelector on that label
// selects the namespace also where netatlas's role may not list Namespaces and the reader gives none of their labels.
it('allows the same calls in the shop cluster when its Namespaces cannot be read', () => {
  const namespacesForbidden: ClusterResources = { ...SHOP, namespaces: [], readErrors: [...SHOP.readErrors, { kind: 'namespaces', reason: 'forbidden' }] };
  expect(rows(namespacesForbidden)).toEqual([
    [gateway, coredns, 'UDP 53, TCP 53', '', 'gateway-allow'], [gateway, frontend, 'TCP 8080', '', 'frontend-allow,gateway-allow'],
    ['outside', gateway, 'TCP 443', '0.0.0.0/0', 'gateway-allow'], [api, coredns, 'UDP 53, TCP 53', '', 'api-allow'],
    [api, postgres, 'TCP 5432', '', 'api-allow,postgres-allow'], [cart, coredns, 'UDP 53, TCP 53', '', 'cart-allow'],
    [cart, api, 'TCP 8443', '', 'api-allow,cart-allow'], [frontend, coredns, 'UDP 53, TCP 53', '', 'frontend-allow'],
    [frontend, cart, 'TCP 8080', '', 'cart-allow,frontend-allow'], [recommender, postgres, 'TCP 5432', '', 'postgres-allow'],
  ]);
});

it('covers only the sides a policy restricts, and no side of a pod no policy selects', () => {
  const { covered } = evaluateNetwork(SHOP);
  expect([covered.has(recommender), covered.has(coredns), covered.get(postgres)]).toEqual([
    false,
    false,
    { ingress: [ref('payments', 'postgres-allow')], egress: [] },
  ]);
});

describe('without policyTypes', () => {
  const untyped = ({ policyTypes: _types, ...spec }: NetworkPolicySpec): NetworkPolicySpec => spec;
  it.each<[string, string, string, { ingress: PolicyRef[]; egress: PolicyRef[] }]>([
    ['a policy with egress rules covers both sides', 'cart-allow', cart, { ingress: [ref('shop', 'cart-allow')], egress: [ref('shop', 'cart-allow')] }],
    ['a policy with no egress rules covers calls in only', 'postgres-allow', postgres, { ingress: [ref('payments', 'postgres-allow')], egress: [] }],
  ])('policyTypes default %#: %s', (_name, name, workload, expected) => {
    expect(evaluateNetwork(withPolicies(SHOP, changed(name, untyped))).covered.get(workload)).toEqual(expected);
  });
  it.each<[string, (spec: NetworkPolicySpec) => NetworkPolicySpec, { ingress: PolicyRef[]; egress: PolicyRef[] }]>([
    ['an empty policyTypes defaults as an absent one does', (spec) => ({ ...spec, policyTypes: [] }), { ingress: [ref('shop', 'cart-allow')], egress: [ref('shop', 'cart-allow')] }],
    ['an empty egress list is no egress rule, so calls out stay open', (spec) => ({ ...untyped(spec), egress: [] }), { ingress: [ref('shop', 'cart-allow')], egress: [] }],
  ])('policyTypes default by length %#: %s', (_name, change, expected) => {
    expect(evaluateNetwork(withPolicies(SHOP, changed('cart-allow', change))).covered.get(cart)).toEqual(expected);
  });
});

it('needs both sides: api-allow also admitting frontend adds no frontend-to-api edge', () => {
  const admitsFrontend = changed('api-allow', (spec) => ({
    ...spec,
    ingress: [...(spec.ingress ?? []), { from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'shop' } }, podSelector: { matchLabels: { app: 'frontend' } } }], ports: [{ port: 8443 }] }],
  }));
  expect(rows(withPolicies(SHOP, admitsFrontend)).filter(([from, to]) => from === frontend && to === api)).toEqual([]);
});

it('leaves nothing into cart when its only Ingress policy has no rules', () => {
  const noRules = networkPolicy('shop', 'cart-allow', { podSelector: { matchLabels: { app: 'cart' } }, policyTypes: ['Ingress'] });
  expect(rows(withPolicies(SHOP, noRules)).filter(([, to]) => to === cart)).toEqual([]);
});

describe('the rules of every policy selecting a pod add up', () => {
  it.each<[string, NetworkPolicyObject, string, string[][]]>([
    [
      'an Ingress policy with no rules beside cart-allow takes nothing away',
      networkPolicy('shop', 'cart-deny-in', { podSelector: { matchLabels: { app: 'cart' } }, policyTypes: ['Ingress'] }),
      cart,
      [[frontend, cart, 'TCP 8080', '', 'cart-allow,frontend-allow']],
    ],
    [
      'a second policy admitting recommender to postgres adds its port',
      networkPolicy('payments', 'postgres-metrics', {
        podSelector: { matchLabels: { app: 'postgres' } },
        policyTypes: ['Ingress'],
        ingress: [{ from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'shop' } }, podSelector: { matchLabels: { app: 'recommender' } } }], ports: [{ port: 9187 }] }],
      }),
      postgres,
      [[api, postgres, 'TCP 5432', '', 'api-allow,postgres-allow'], [recommender, postgres, 'TCP 5432, TCP 9187', '', 'postgres-allow,postgres-metrics']],
    ],
  ])('union %#: %s', (_name, p, into, expected) => {
    expect(rows(withPolicies(SHOP, p)).filter(([, to]) => to === into)).toEqual(expected);
  });
});

it('selects peers by namespace too: a gateway copy in shop is not let into frontend', () => {
  const copy = SHOP.pods
    .filter((p) => p.workload.name === 'gateway')
    .map((p) => ({ ...p, namespace: 'shop', name: `shop-${p.name}`, mesh: 'sidecar' as const }));
  expect(rows({ ...SHOP, pods: [...SHOP.pods, ...copy] }).filter(([from]) => from === 'shop/Deployment/gateway')).toEqual([]);
});

describe('a rule with no peers', () => {
  it.each<[string, (spec: NetworkPolicySpec) => NetworkPolicySpec, AnyPeerRule[], string]>([
    [
      'from left out',
      (spec) => ({ ...spec, ingress: [{ ports: [{ port: 8080 }] }] }),
      [{ workload: cart, side: 'ingress', ports: [{ protocol: 'TCP', from: 8080, to: 8080 }], via: [ref('shop', 'cart-allow')] }],
      'TCP 8080',
    ],
    [
      'from an empty list',
      (spec) => ({ ...spec, ingress: [{ from: [], ports: [{ port: 8080 }] }] }),
      [{ workload: cart, side: 'ingress', ports: [{ protocol: 'TCP', from: 8080, to: 8080 }], via: [ref('shop', 'cart-allow')] }],
      'TCP 8080',
    ],
    [
      'to left out, on a named port, keeps the name',
      (spec) => ({ ...spec, egress: [{ ports: [{ protocol: 'UDP', port: 'dns' }] }] }),
      [{ workload: cart, side: 'egress', ports: [{ protocol: 'UDP', name: 'dns' }], via: [ref('shop', 'cart-allow')] }],
      'UDP port named dns',
    ],
  ])('any peer %#: %s', (_name, change, expected, text) => {
    const marks = evaluateNetwork(withPolicies(SHOP, changed('cart-allow', change))).anyPeer;
    expect([marks, marks.map((m) => formatPorts(m.ports))]).toEqual([expected, [text]]);
  });
});

describe('ipBlock peers', () => {
  it.each<[string, NetworkPolicyObject, string[][]]>([
    [
      'calls in from outside name the block and its exceptions',
      changed('gateway-allow', (spec) => ({ ...spec, ingress: [{ from: [{ ipBlock: { cidr: '0.0.0.0/0', except: ['10.0.0.0/8', '192.168.0.0/16'] } }], ports: [{ port: 443 }] }] })),
      [['outside', gateway, 'TCP 443', '0.0.0.0/0 except 10.0.0.0/8, 192.168.0.0/16', 'gateway-allow']],
    ],
    [
      'calls out to outside name the block',
      changed('api-allow', (spec) => ({ ...spec, egress: [...(spec.egress ?? []), { to: [{ ipBlock: { cidr: '203.0.113.0/24' } }], ports: [{ port: 443 }] }] })),
      [['outside', gateway, 'TCP 443', '0.0.0.0/0', 'gateway-allow'], [api, 'outside', 'TCP 443', '203.0.113.0/24', 'api-allow']],
    ],
    // A port name resolves only on a pod, so no port of an address outside the cluster has one.
    [
      'calls out to outside on a named port allow nothing, so they draw no edge',
      changed('api-allow', (spec) => ({ ...spec, egress: [...(spec.egress ?? []), { to: [{ ipBlock: { cidr: '0.0.0.0/0' } }], ports: [{ protocol: 'TCP', port: 'https' }] }] })),
      [['outside', gateway, 'TCP 443', '0.0.0.0/0', 'gateway-allow']],
    ],
    [
      'calls in from outside on a port name the pod does not have allow nothing, so they draw no edge',
      changed('gateway-allow', (spec) => ({ ...spec, ingress: [{ from: [{ ipBlock: { cidr: '0.0.0.0/0' } }], ports: [{ protocol: 'TCP', port: 'metrics' }] }] })),
      [],
    ],
  ])('ipBlock %#: %s', (_name, p, expected) => {
    expect(rows(withPolicies(SHOP, p)).filter(([from, to]) => from === 'outside' || to === 'outside')).toEqual(expected);
  });
});

/** The one class of a SHOP workload among `classes`, which has one, as every SHOP workload does. */
const classOf = (classes: readonly PodClass[], workload: string) => {
  const c = classes.find((x) => x.workloadId === workload);
  if (!c) throw new Error(`no class of ${workload}`);
  return c;
};

// It answers for any pair, edge or not: two open sides draw no edge, yet allow every port.
it.each<[string, string, string]>([
  [frontend, cart, 'TCP 8080'],
  [recommender, postgres, 'TCP 5432'],
  [frontend, recommender, ''],
  [postgres, recommender, 'every port'],
])('between %s and %s gives what both sides allow', (from, to, expected) => {
  const e = networkEvaluator(SHOP);
  expect(formatPorts(e.between(classOf(e.classes, from), classOf(e.classes, to)))).toBe(expected);
});

// A caller may build its own classes: an equal class must read as the evaluator's own, never as open.
it('answers for an equal class from another podClasses call as for its own', () => {
  const e = networkEvaluator(SHOP), other = podClasses(SHOP.pods);
  const verdict = (classes: readonly PodClass[]) => {
    const [from, to] = [classOf(classes, frontend), classOf(classes, recommender)];
    return [e.egress(from, to).restrictedBy.map((p) => p.name), formatPorts(e.between(from, to))];
  };
  expect([verdict(e.classes), verdict(other)]).toStrictEqual([
    [['frontend-allow'], ''],
    [['frontend-allow'], ''],
  ]);
});

const withEgress = (name: string, rule: NetworkPolicySpec['egress']) => changed(name, (spec) => ({ ...spec, egress: [...(spec.egress ?? []), ...(rule ?? [])] }));

// Only an ipBlock peer or a rule with no peers reaches an address; a pod peer reaches pods alone.
it.each<[string, ClusterResources, string, 'any' | AddressRule[]]>([
  ['no policy restricts its egress, so any address', SHOP, recommender, 'any'],
  ['rules that name pods reach no address', SHOP, frontend, []],
  [
    'an ipBlock peer gives its block, its ports and its policy',
    withPolicies(SHOP, withEgress('api-allow', [{ to: [{ ipBlock: { cidr: '203.0.113.0/24' } }], ports: [{ port: 443 }] }])),
    api,
    [{ block: { cidr: '203.0.113.0/24' }, ports: [{ protocol: 'TCP', from: 443, to: 443 }], via: ref('payments', 'api-allow') }],
  ],
  [
    'a rule with no peers reaches any address, so its block is null',
    withPolicies(SHOP, withEgress('cart-allow', [{ ports: [{ port: 443 }] }])),
    cart,
    [{ block: null, ports: [{ protocol: 'TCP', from: 443, to: 443 }], via: ref('shop', 'cart-allow') }],
  ],
])('addresses %#: %s', (_name, r, workload, expected) => {
  const e = networkEvaluator(r);
  expect(e.addresses(classOf(e.classes, workload))).toStrictEqual(expected);
});

describe('NetworkPolicies where Cilium enforces them', () => {
  const db = 'shop/StatefulSet/db';
  /** A NetworkPolicy that restricts the ingress of the pods `podSelector` selects in shop, and lets nothing in. */
  const isolating = (podSelector: Record<string, string>) =>
    networkPolicy('shop', 'db-isolated', { podSelector: { matchLabels: podSelector }, policyTypes: ['Ingress'], ingress: [] });
  const dbCovered = (r: ClusterResources, podSelector: Record<string, string>) => evaluateNetwork(withPolicies(withDb(r), isolating(podSelector))).covered.get(db) ?? null;

  // Cilium matches a NetworkPolicy's selector against the labels its filter keeps, which by default leave out the name a
  // StatefulSet gives each of its pods; Calico matches the pod's labels as they are.
  it("selects no pod by a label Cilium's default filter leaves out, where Calico selects it", () => {
    const podName = { 'statefulset.kubernetes.io/pod-name': 'db-0' };
    expect([dbCovered(CILIUM, podName), dbCovered(SHOP, podName), dbCovered(CILIUM, { app: 'db' })]).toStrictEqual([
      null,
      { ingress: [ref('shop', 'db-isolated')], egress: [] },
      { ingress: [ref('shop', 'db-isolated')], egress: [] },
    ]);
  });

  // Cilium sees a pod on the host network as its node, so a NetworkPolicy that selects its labels does not restrict it.
  it("leaves cart's pods on the host network unrestricted by cart-allow where Cilium enforces, and restricts them where Calico does", () => {
    const hostCart = (r: ClusterResources) => {
      const moved = withHostNetwork(r, 'cart-6d5f7c9b8-4xkqz'), e = networkEvaluator(moved), frontend = classIn(moved, 'shop/frontend');
      return {
        onHostNetwork: e.ingress(hostNetworkClassIn(moved, 'shop/cart', true), frontend).restricted,
        offHostNetwork: e.ingress(hostNetworkClassIn(moved, 'shop/cart', false), frontend).restricted,
        partlyRestricted: evaluateNetwork(moved).partlyRestricted.has(cart),
      };
    };
    expect([hostCart(CILIUM), hostCart(SHOP)]).toStrictEqual([
      { onHostNetwork: false, offHostNetwork: true, partlyRestricted: true },
      { onHostNetwork: true, offHostNetwork: true, partlyRestricted: false },
    ]);
  });

  // Cilium sees a caller or callee on the host network as its node, which no pod or namespace selector of a NetworkPolicy
  // stands for; where netatlas cannot tell whether Cilium runs, it cannot tell either. Every pod of shop is restricted by
  // shop-calls, on TCP 9100, which only it allows: in from node-agent and frontend by their app, out to the namespace shop.
  // Cilium's settings here leave the node's calls into its own pods to policy, so that only the policy decides them.
  it('matches no caller or callee on the host network by a pod or namespace selector where Cilium enforces, and matches it as a pod where Calico does', () => {
    const shopCalls = networkPolicy('shop', 'shop-calls', {
      podSelector: {},
      policyTypes: ['Ingress', 'Egress'],
      ingress: [{ from: [{ podSelector: { matchExpressions: [{ key: 'app', operator: 'In', values: ['node-agent', 'frontend'] }] } }], ports: [{ port: 9100, protocol: 'TCP' }] }],
      egress: [{ to: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'shop' } } }], ports: [{ port: 9100, protocol: 'TCP' }] }],
    });
    const calls = (base: ClusterResources) => {
      const r = withPolicies(withNodeAgent(base), shopCalls), e = networkEvaluator(r);
      const read = (v: SideVerdict) => ({ ports: formatPorts(v.ports), maybe: formatPorts(v.maybe), cannotTell: v.cannotTell.map((x) => ({ ...(x.policy && { policy: x.policy.name }), reason: x.reason })) });
      const of = (w: string) => classIn(r, w);
      return {
        intoRecommenderFromNodeAgent: read(e.ingress(of('shop/recommender'), of('shop/node-agent'))),
        intoRecommenderFromFrontend: read(e.ingress(of('shop/recommender'), of('shop/frontend'))),
        outOfFrontendToNodeAgent: read(e.egress(of('shop/frontend'), of('shop/node-agent'))),
        outOfFrontendToRecommender: read(e.egress(of('shop/frontend'), of('shop/recommender'))),
      };
    };
    const sure = (ports: string) => ({ ports, maybe: '', cannotTell: [] });
    const settings = "netatlas cannot read Cilium's settings";
    expect([calls(withSettings(CILIUM, { allowLocalhost: 'policy' })), calls(SHOP)]).toStrictEqual([
      { intoRecommenderFromNodeAgent: sure(''), intoRecommenderFromFrontend: sure('TCP 9100'), outOfFrontendToNodeAgent: sure(''), outOfFrontendToRecommender: sure('TCP 9100') },
      {
        intoRecommenderFromNodeAgent: sure('TCP 9100'),
        intoRecommenderFromFrontend: sure('TCP 9100'),
        outOfFrontendToNodeAgent: sure('TCP 9100'),
        outOfFrontendToRecommender: sure('TCP 9100'),
      },
    ]);
    // Where Cilium may run and its settings are unread, a namespace selector, which no label filter changes, is unsure only
    // of the callee on the host network. Unread settings may also turn enforcement off, so every other port is maybe.
    const unread = calls(withDaemonSetsForbidden(CILIUM));
    expect([unread.outOfFrontendToNodeAgent, unread.outOfFrontendToRecommender]).toStrictEqual([
      { ports: '', maybe: 'every port', cannotTell: [{ reason: settings }, { policy: 'shop-calls', reason: settings }] },
      { ports: 'TCP 9100', maybe: 'TCP 1-9099, TCP 9101-65535, every UDP port, every SCTP port', cannotTell: [{ reason: settings }] },
    ]);
  });

  // Where a Cilium kind holds a policy and netatlas finds no Cilium agent, Cilium may or may not see node-agent as its
  // node. The settings were read, so what netatlas does not know is whether Cilium runs, and the reason says that.
  it("gives the reason that netatlas found no Cilium agent where it cannot tell whether a NetworkPolicy's peer on the host network matches, with Cilium's settings read", () => {
    const frontendOut = networkPolicy('shop', 'frontend-out', {
      podSelector: { matchLabels: { app: 'frontend' } },
      policyTypes: ['Egress'],
      egress: [{ to: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'shop' } } }] }],
    });
    // A Cilium policy in legacy, so that the cluster's Cilium kinds hold one; it selects nothing of shop.
    const legacyIn = cnp('legacy', 'client-in', { spec: { endpointSelector: { matchLabels: { app: 'client' } }, ingress: [{ fromEndpoints: [{ matchLabels: { app: 'cart' } }] }] } });
    const r = withPolicies(withCilium({ ...withNodeAgent(CILIUM), enforcer: 'Calico' }, legacyIn), frontendOut);
    expect(read(networkEvaluator(r).egress(classIn(r, 'shop/frontend'), classIn(r, 'shop/node-agent')))).toStrictEqual({
      ports: '',
      maybe: 'every port',
      cannotTell: [{ reason: NO_AGENT_REASON }, { policy: 'frontend-out', reason: NO_AGENT_REASON }],
    });
  });

  // Cilium lets the node into each pod on it, also into one a NetworkPolicy restricts, unless allow-localhost is policy
  // (Kubernetes page of Cilium's docs; pkg/policy/repository.go:492-494 at v1.20.5). A caller on the host network has the
  // node's identity, and netatlas does not know whether it runs on the callee's node.
  it("cannot tell whether a caller on the host network reaches cart, which cart-allow restricts, unless Cilium's settings leave the node to policy", () => {
    const intoCart = (r: ClusterResources) => {
      const e = networkEvaluator(r);
      return [e.ingress(classIn(r, 'shop/cart'), classIn(r, 'shop/node-agent')), e.ingress(classIn(r, 'shop/cart'), classIn(r, 'shop/frontend'))].map(read);
    };
    const fromFrontend = { ports: 'TCP 8080', maybe: '', cannotTell: [] };
    expect([intoCart(withNodeAgent(CILIUM)), intoCart(withSettings(withNodeAgent(CILIUM), { allowLocalhost: 'policy' }))]).toStrictEqual([
      [{ ports: '', maybe: 'every port', cannotTell: [{ reason: HOST_NETWORK }] }, fromFrontend],
      [{ ports: '', maybe: '', cannotTell: [] }, fromFrontend],
    ]);
  });

  // With policy-cidr-match-mode nodes, Cilium lets an address range match nodes, and a pod on the host network has its
  // node's address. A NetworkPolicy's ipBlock and a Cilium rule's fromCIDR are the same range to Cilium, so they answer
  // alike. allow-localhost is policy here, so that only the range decides.
  it.each<[string, (r: ClusterResources) => ClusterResources]>([
    ['a NetworkPolicy', (r) => withPolicies(r, networkPolicy('shop', 'client-nodes', { podSelector: { matchLabels: { app: 'client' } }, policyTypes: ['Ingress'], ingress: [{ from: [{ ipBlock: { cidr: '10.0.0.0/8' } }] }] }))],
    ['a Cilium policy', (r) => withCilium(r, validated(cnp('shop', 'client-nodes', { spec: { endpointSelector: { matchLabels: { app: 'client' } }, ingress: [{ fromCIDR: ['10.0.0.0/8'] }] } })))],
  ])("cannot tell whether %s's address range lets a caller on the host network in where Cilium's address rules match nodes", (_case, withRange) => {
    const fromNodeAgent = (cidrMatchNodes: boolean) => {
      const r = withRange(withSettings(withNodeAgent(CILIUM), { cidrMatchNodes, allowLocalhost: 'policy' }));
      return read(networkEvaluator(r).ingress(classIn(r, 'shop/client'), classIn(r, 'shop/node-agent')));
    };
    expect([fromNodeAgent(true), fromNodeAgent(false)]).toStrictEqual([
      { ports: '', maybe: 'every port', cannotTell: [{ policy: 'client-nodes', reason: HOST_NETWORK }] },
      { ports: '', maybe: '', cannotTell: [] },
    ]);
  });
});

/** A side as a person reads it: its ports in words, and why it cannot tell, by policy name where a policy is why. */
const read = (v: SideVerdict) => ({
  ports: formatPorts(v.ports),
  maybe: formatPorts(v.maybe),
  cannotTell: v.cannotTell.map((x) => ({ ...(x.policy && { policy: x.policy.name }), reason: x.reason })),
});

const HOST_NETWORK = "shop / node-agent uses the node's network, and netatlas does not know which node it runs on";
