import { describe, expect, it } from 'vitest';
import {
  checksOf,
  CILIUM_DEFAULTS,
  ciliumAgent,
  ciliumEnforced,
  ciliumEntries,
  ciliumOutcome,
  ciliumStates,
  enforcementOf,
  labelView,
  matchesCilium,
  REASON,
  SETTINGS_REASON,
  subjectOf,
  type CiliumChecks,
  type CiliumOutcome,
  type CiliumPolicyState,
} from './cilium';
import { blockAdmits } from './cidr';
import { OUTSIDE, podClasses, type PodClass } from './classes';
import {
  ccnp,
  CILIUM,
  classIn,
  cnp,
  hostNetworkClassIn,
  validated,
  withCilium,
  withDaemonSetsForbidden,
  withDb,
  withForbidden,
  withHostNetwork,
  withNamespaceLabels,
  withNodeAgent,
  withPodPorts,
  withoutCiliumAgent,
  withoutCiliumKinds,
  withoutNetworkPolicies,
  withSettings,
} from './fixtures/cilium';
import { app, endpointSlice, legacyOf, service, SHOP, withEndpointSlices, withPodIps, withServices } from './fixtures/shop';
import { evaluateNetwork, networkEvaluator, type AddressRule, type Holds, type SideVerdict } from './network';
import { formatPorts } from './ports';
import type { CiliumEgressRule, CiliumIngressRule, CiliumPolicyObject, CiliumPortProtocol, CiliumRule, CiliumSettings, ClusterResources, LabelSelector, Labels } from './types';

// The words Cilium writes when it refuses a rule, from pkg/policy/api/rule_validation.go at v1.20.5. Its operator
// writes the same words, unchanged, as the message of the object's Valid condition (operator/pkg/networkpolicy/validator.go:220-226).

/** rule_validation.go:67. */
const NO_SELECTOR = 'rule must have one of EndpointSelector or NodeSelector';
/** rule_validation.go:70. */
const BOTH_SELECTORS = 'rule cannot have both EndpointSelector and NodeSelector';
/** rule_validation.go:44. */
const NO_DIRECTION = 'rule must have at least one of Ingress, IngressDeny, Egress, EgressDeny';
/** rule_validation.go:27, returned at :153-155 for an ingress rule. */
const ICMPS_BESIDE_PORTS = 'the ICMPs block may only be present without ToPorts. Define a separate rule to use ToPorts';
/** rule_validation.go:25, with the flag's name from pkg/option/config.go:955, returned at :220-222 and :255. */
const NODES_NEED_THEIR_SETTING = 'FromNodes/ToNodes rules can only be applied when the "enable-node-selector-labels" flag is set';
/** rule_validation.go:141 on ingress. */
const NO_L7_PROXY = 'L7 policy is not supported since L7 proxy is not enabled';
/**
 * rule_validation.go:411-417. Cilium walks a Go map of the rule's peer fields (:459-469) to find the two it names, and Go
 * gives no order to a map, so its message may name either field first.
 */
const ENDPOINTS_BESIDE_ADDRESSES = ['combining ToEndpoints and ToCIDR is not supported yet', 'combining ToCIDR and ToEndpoints is not supported yet'];

/** Cilium's own defaults for the two settings its checks read: the L7 proxy on, nodes not selected by their labels. */
const DEFAULTS: CiliumChecks = { l7Proxy: true, nodeSelectorLabels: false };

/** An outcome as a row reads it: how many rules and whether one is a host policy, or why Cilium refuses the object. */
const outcome = (o: CiliumOutcome) => (o.kind === 'rules' ? { kind: o.kind, rules: o.rules.length, host: o.host } : { kind: o.kind, why: o.why });

const port = (n: number) => ({ ports: [{ port: String(n), protocol: 'TCP' }] });

/** A node label every control-plane node of a kubeadm or kind cluster carries. */
const CONTROL_PLANE = { matchLabels: { 'node-role.kubernetes.io/control-plane': '' } };

/** Every workload of the Cilium cluster with what `holds` says of its one class. */
const everyClass = (holds: (c: PodClass) => Holds) => Object.fromEntries(podClasses(CILIUM.pods).map((c) => [c.workloadId, holds(c)]));

describe("Cilium's policy objects", () => {
  it("takes Cilium's own defaults for the settings its checks read", () => {
    expect(CILIUM_DEFAULTS).toStrictEqual({ l7Proxy: true, nodeSelectorLabels: false });
  });

  it('reads every rule of an object, whether it holds one rule in spec, a list in specs, or both', () => {
    const toCart: CiliumRule = { endpointSelector: app('client'), egress: [{ toEndpoints: [app('cart')] }] };
    const toRecommender: CiliumRule = { endpointSelector: app('client'), egress: [{ toEndpoints: [app('recommender')] }] };
    const objects = [
      cnp('shop', 'client-out', { spec: toCart }),
      cnp('shop', 'client-out', { specs: [toCart, toRecommender] }),
      cnp('shop', 'client-out', { spec: toCart, specs: [toCart, toRecommender] }),
    ];
    expect(objects.map((p) => outcome(ciliumOutcome(p, DEFAULTS)))).toStrictEqual([
      { kind: 'rules', rules: 1, host: false },
      { kind: 'rules', rules: 2, host: false },
      { kind: 'rules', rules: 3, host: false },
    ]);
  });

  // Each object holds one rule of client's; the second rule of each row is the same without its fault, or the same rule
  // under the settings that allow it.
  it.each<[string, CiliumRule, CiliumChecks, unknown, CiliumRule, CiliumChecks]>([
    [
      'an egress rule that names both endpoints and addresses',
      { endpointSelector: app('client'), egress: [{ toEndpoints: [app('cart')], toCIDR: ['203.0.113.0/24'] }] },
      DEFAULTS,
      expect.toBeOneOf(ENDPOINTS_BESIDE_ADDRESSES),
      { endpointSelector: app('client'), egress: [{ toEndpoints: [app('cart')] }] },
      DEFAULTS,
    ],
    [
      'ICMP types beside ports in one ingress rule',
      { endpointSelector: app('client'), ingress: [{ fromEndpoints: [app('frontend')], toPorts: [port(8080)], icmps: [{ fields: [{ type: 8 }] }] }] },
      DEFAULTS,
      ICMPS_BESIDE_PORTS,
      { endpointSelector: app('client'), ingress: [{ fromEndpoints: [app('frontend')], icmps: [{ fields: [{ type: 8 }] }] }] },
      DEFAULTS,
    ],
    [
      'a rule that selects neither pods nor nodes',
      { ingress: [{ fromEndpoints: [app('frontend')] }] },
      DEFAULTS,
      NO_SELECTOR,
      { endpointSelector: app('client'), ingress: [{ fromEndpoints: [app('frontend')] }] },
      DEFAULTS,
    ],
    [
      'a rule that selects both pods and nodes',
      { endpointSelector: app('client'), nodeSelector: CONTROL_PLANE, ingress: [{ fromEndpoints: [app('frontend')] }] },
      DEFAULTS,
      BOTH_SELECTORS,
      { endpointSelector: app('client'), ingress: [{ fromEndpoints: [app('frontend')] }] },
      DEFAULTS,
    ],
    ['a rule with no ingress, ingressDeny, egress or egressDeny', { endpointSelector: app('client') }, DEFAULTS, NO_DIRECTION, { endpointSelector: app('client'), ingress: [{}] }, DEFAULTS],
    ['a rule whose only direction is an empty list', { endpointSelector: app('client'), ingress: [] }, DEFAULTS, NO_DIRECTION, { endpointSelector: app('client'), ingress: [{}] }, DEFAULTS],
    [
      'nodes as callers while Cilium does not select nodes by their labels',
      { endpointSelector: app('client'), ingress: [{ fromNodes: [CONTROL_PLANE] }] },
      DEFAULTS,
      NODES_NEED_THEIR_SETTING,
      { endpointSelector: app('client'), ingress: [{ fromNodes: [CONTROL_PLANE] }] },
      { l7Proxy: true, nodeSelectorLabels: true },
    ],
    [
      "rules on HTTP requests while Cilium's L7 proxy is off",
      { endpointSelector: app('client'), ingress: [{ fromEndpoints: [app('frontend')], toPorts: [{ ...port(8080), rules: { http: [{ method: 'GET', path: '/cart' }] } }] }] },
      { l7Proxy: false, nodeSelectorLabels: false },
      NO_L7_PROXY,
      { endpointSelector: app('client'), ingress: [{ fromEndpoints: [app('frontend')], toPorts: [{ ...port(8080), rules: { http: [{ method: 'GET', path: '/cart' }] } }] }] },
      DEFAULTS,
    ],
  ])('refuses the whole object for %s, in the words Cilium writes, and takes it without the fault', (_case, faulty, checks, why, fixed, fixedChecks) => {
    const refused = outcome(ciliumOutcome(cnp('shop', 'client-rule', { spec: faulty }), checks));
    const taken = outcome(ciliumOutcome(cnp('shop', 'client-rule', { spec: fixed }), fixedChecks));
    expect([refused, taken]).toStrictEqual([
      { kind: 'refused', why },
      { kind: 'rules', rules: 1, host: false },
    ]);
  });

  // Cilium takes an object whole or not at all: one rule that fails its checks ends the parse of every rule beside it.
  it('refuses an object whole when one of its rules fails a check, in the words of that rule', () => {
    const valid: CiliumRule = { endpointSelector: app('client'), egress: [{ toEndpoints: [app('cart')] }] };
    const faulty: CiliumRule = { endpointSelector: app('client'), egress: [{ toEndpoints: [app('cart')], toCIDR: ['203.0.113.0/24'] }] };
    const both = outcome(ciliumOutcome(cnp('shop', 'client-out', { specs: [valid, faulty] }), DEFAULTS));
    const faultyAlone = outcome(ciliumOutcome(cnp('shop', 'client-out', { spec: faulty }), DEFAULTS));
    const bothValid = outcome(ciliumOutcome(cnp('shop', 'client-out', { specs: [valid, valid] }), DEFAULTS));
    expect([both, both, bothValid]).toStrictEqual([
      { kind: 'refused', why: expect.toBeOneOf(ENDPOINTS_BESIDE_ADDRESSES) },
      faultyAlone,
      { kind: 'rules', rules: 2, host: false },
    ]);
  });

  // Cilium's operator also checks what netatlas does not, such as mutual authentication while that feature is off, and
  // writes the result in the object's Valid condition.
  it("refuses an object whose Valid condition is False, in the condition's words, or in its check's words when the condition has none", () => {
    const authenticated: CiliumRule = { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('frontend')], authentication: { mode: 'required' } }] };
    const condition = (status: string, message?: string) => ({ conditions: [{ type: 'Valid', status, ...(message !== undefined && { message }) }] });
    // operator/pkg/networkpolicy/validator.go:195 and :222.
    const mutualAuthOff = 'mutual auth feature is disabled but an ingress auth rule is defined in policy';
    const outcomes = [
      cnp('shop', 'cart-in', { spec: authenticated, status: condition('False', mutualAuthOff) }),
      cnp('shop', 'cart-in', { spec: authenticated, status: condition('True', 'Policy validation succeeded') }),
      cnp('shop', 'cart-in', { spec: authenticated }),
      cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart') }, status: condition('False') }),
    ].map((p) => outcome(ciliumOutcome(p, DEFAULTS)));
    expect(outcomes).toStrictEqual([
      { kind: 'refused', why: mutualAuthOff },
      { kind: 'rules', rules: 1, host: false },
      { kind: 'rules', rules: 1, host: false },
      { kind: 'refused', why: NO_DIRECTION },
    ]);
  });

  // Cilium's agent checks every object again with its own settings, which are the settings netatlas read, so an object
  // the operator found valid under other settings still does nothing.
  it("refuses an object whose Valid condition is True when it fails a check under the settings netatlas read, in that check's words", () => {
    const http: CiliumRule = {
      endpointSelector: app('cart'),
      ingress: [{ fromEndpoints: [app('frontend')], toPorts: [{ ...port(8080), rules: { http: [{ method: 'GET', path: '/cart' }] } }] }],
    };
    const markedValid = cnp('shop', 'cart-in', { spec: http, status: { conditions: [{ type: 'Valid', status: 'True', message: 'Policy validation succeeded' }] } });
    expect([outcome(ciliumOutcome(markedValid, { l7Proxy: false, nodeSelectorLabels: false })), outcome(ciliumOutcome(markedValid, DEFAULTS))]).toStrictEqual([
      { kind: 'refused', why: NO_L7_PROXY },
      { kind: 'rules', rules: 1, host: false },
    ]);
  });

  it('refuses an object that passes every check when its Valid condition is False with no message, and says Cilium gave no reason', () => {
    const rule: CiliumRule = { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('frontend')] }] };
    const notValid = cnp('shop', 'cart-in', { spec: rule, status: { conditions: [{ type: 'Valid', status: 'False' }] } });
    expect([outcome(ciliumOutcome(notValid, DEFAULTS)), outcome(ciliumOutcome(cnp('shop', 'cart-in', { spec: rule }), DEFAULTS))]).toStrictEqual([
      { kind: 'refused', why: 'Cilium marked it as not valid and gave no reason' },
      { kind: 'rules', rules: 1, host: false },
    ]);
  });

  // Cilium's agent parses spec first, then specs in order, and stops at the first rule that fails. Its operator joins the
  // words of every faulty rule into the Valid condition's message (operator/pkg/networkpolicy/validator.go:101-113).
  it('gives the words of the first faulty rule, spec before specs, unless a Valid condition says why', () => {
    const icmpsBesidePorts: CiliumRule = {
      endpointSelector: app('client'),
      ingress: [{ fromEndpoints: [app('frontend')], toPorts: [port(8080)], icmps: [{ fields: [{ type: 8 }] }] }],
    };
    const noDirection: CiliumRule = { endpointSelector: app('client') };
    const joined = `${ICMPS_BESIDE_PORTS}\n${NO_DIRECTION}`;
    expect(
      [
        cnp('shop', 'client-rules', { specs: [icmpsBesidePorts, noDirection] }),
        cnp('shop', 'client-rules', { specs: [noDirection, icmpsBesidePorts] }),
        cnp('shop', 'client-rules', { spec: noDirection, specs: [icmpsBesidePorts] }),
        cnp('shop', 'client-rules', { spec: icmpsBesidePorts, specs: [noDirection] }),
        cnp('shop', 'client-rules', { specs: [noDirection, icmpsBesidePorts], status: { conditions: [{ type: 'Valid', status: 'False', message: joined }] } }),
      ].map((p) => outcome(ciliumOutcome(p, DEFAULTS))),
    ).toStrictEqual([
      { kind: 'refused', why: ICMPS_BESIDE_PORTS },
      { kind: 'refused', why: NO_DIRECTION },
      { kind: 'refused', why: NO_DIRECTION },
      { kind: 'refused', why: ICMPS_BESIDE_PORTS },
      { kind: 'refused', why: joined },
    ]);
  });

  // Only a cluster-wide policy may select nodes (operator/pkg/networkpolicy/validator.go:206-216).
  it('refuses a namespaced policy with a nodeSelector in the words of Cilium, and takes the same rule as a host policy in a cluster-wide one', () => {
    const forNodes: CiliumRule = { nodeSelector: CONTROL_PLANE, ingress: [{ fromEntities: ['cluster'] }] };
    const hostOf = (o: CiliumOutcome) => (o.kind === 'rules' ? { kind: o.kind, host: o.host } : { kind: o.kind, why: o.why });
    expect([hostOf(ciliumOutcome(cnp('shop', 'nodes-in', { spec: forNodes }), DEFAULTS)), hostOf(ciliumOutcome(ccnp('nodes-in', { spec: forNodes }), DEFAULTS))]).toStrictEqual([
      { kind: 'refused', why: 'CiliumNetworkPolicy rule cannot have NodeSelector, use CiliumClusterwideNetworkPolicy instead' },
      { kind: 'rules', host: true },
    ]);
  });
});

describe('the pods a Cilium policy selects', () => {
  // Cilium adds the policy's own namespace to its endpointSelector and drops any namespace written there.
  it("selects only its own namespace's pods in a namespaced policy, whatever namespace its selector names, and every namespace's in a cluster-wide one", () => {
    const shopCart = classIn(CILIUM, 'shop/cart'), legacyCart = classIn(CILIUM, 'legacy/cart');
    const plain: CiliumRule = { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('frontend')] }] };
    const namingLegacy: CiliumRule = { endpointSelector: { matchLabels: { app: 'cart', 'k8s:io.kubernetes.pod.namespace': 'legacy' } }, ingress: [{ fromEndpoints: [app('frontend')] }] };
    const carts = (p: CiliumPolicyObject, rule: CiliumRule) => [subjectOf(p, rule)(shopCart), subjectOf(p, rule)(legacyCart)];
    expect([
      carts(cnp('shop', 'cart-in', { spec: plain }), plain),
      carts(cnp('shop', 'cart-in', { spec: namingLegacy }), namingLegacy),
      carts(cnp('legacy', 'cart-in', { spec: plain }), plain),
      carts(ccnp('cart-in', { spec: plain }), plain),
    ]).toStrictEqual([
      ['yes', 'no'],
      ['yes', 'no'],
      ['no', 'yes'],
      ['yes', 'yes'],
    ]);
  });

  // A rule with a nodeSelector is a host policy: it applies to nodes, which no pod class stands for.
  it('reads a rule with a nodeSelector as a host policy that selects no pod, and one with an empty endpointSelector as selecting every pod', () => {
    const forNodes: CiliumRule = { nodeSelector: CONTROL_PLANE, ingress: [{ fromEntities: ['cluster'] }] };
    const forPods: CiliumRule = { endpointSelector: {}, ingress: [{ fromEntities: ['cluster'] }] };
    const hostPolicy = ccnp('nodes-in', { spec: forNodes }), podPolicy = ccnp('pods-in', { spec: forPods });
    const hostOf = (o: CiliumOutcome) => (o.kind === 'rules' ? { kind: o.kind, host: o.host } : { kind: o.kind });
    const every = (holds: Holds) => ({
      'ingress/Deployment/gateway': holds,
      'shop/Deployment/frontend': holds,
      'shop/Deployment/cart': holds,
      'shop/Deployment/recommender': holds,
      'payments/Deployment/api': holds,
      'payments/Deployment/postgres': holds,
      'kube-system/Deployment/coredns': holds,
      'shop/Deployment/client': holds,
      'legacy/Deployment/client': holds,
      'legacy/Deployment/cart': holds,
    });
    expect([
      hostOf(ciliumOutcome(hostPolicy, DEFAULTS)),
      everyClass(subjectOf(hostPolicy, forNodes)),
      hostOf(ciliumOutcome(podPolicy, DEFAULTS)),
      everyClass(subjectOf(podPolicy, forPods)),
    ]).toStrictEqual([{ kind: 'rules', host: true }, every('no'), { kind: 'rules', host: false }, every('yes')]);
  });
});

describe('the state of each Cilium policy', () => {
  // The objects are given in name order, so the row holds whether the list keeps their order or sorts them by name.
  it('lists each Cilium object with why Cilium refuses it and whether it is a host policy, and none where the cluster does not serve the kinds', () => {
    const r = withCilium(
      CILIUM,
      cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('frontend')] }] } }),
      cnp('shop', 'client-nothing', { spec: { endpointSelector: app('client') } }),
      ccnp('nodes-in', { spec: { nodeSelector: CONTROL_PLANE, ingress: [{ fromEntities: ['cluster'] }] } }),
    );
    expect([ciliumStates(r).map((s: CiliumPolicyState) => [s.ref, s.refused ?? null, s.host]), ciliumStates(SHOP)]).toStrictEqual([
      [
        [{ kind: 'CiliumNetworkPolicy', namespace: 'shop', name: 'cart-in' }, null, false],
        [{ kind: 'CiliumNetworkPolicy', namespace: 'shop', name: 'client-nothing' }, NO_DIRECTION, false],
        [{ kind: 'CiliumClusterwideNetworkPolicy', namespace: '', name: 'nodes-in' }, null, true],
      ],
      [],
    ]);
  });
});

// Each agent keeps the rules of the last version it took, and returns on a version it refuses before taking it
// (pkg/policy/k8s/cilium_network_policy.go:140-146 at v1.20.5), so an object edited into one Cilium refuses may still be
// enforced as it was. Kubernetes counts an object's edits in metadata.generation, which starts at 1.
describe('a Cilium policy Cilium refused after an edit', () => {
  const PREVIOUS = 'Cilium refused this version of it, and may still enforce the version before';
  const rule = (more: object): CiliumRule => ({ endpointSelector: app('client'), ingress: [{ fromEndpoints: [app('frontend')], toPorts: [port(8080)], ...more }] });
  const refusedInItsCondition = cnp('shop', 'client-in', { spec: rule({}), status: { conditions: [{ type: 'Valid', status: 'False', message: 'port must be specified' }] } });
  const refusedByACheck = cnp('shop', 'client-in', { spec: rule({ icmps: [{ fields: [{ type: 8 }] }] }) });
  const atGeneration = (p: CiliumPolicyObject, generation?: number): CiliumPolicyObject => ({ ...p, metadata: { ...p.metadata, ...(generation !== undefined && { generation }) } });
  /** client's ingress from recommender and from frontend, its egress to recommender, and cart's ingress from frontend. */
  const calls = (r: ClusterResources) => {
    const s = sidesOf(r);
    return [s.into('shop/client', 'shop/recommender'), s.into('shop/client', 'shop/frontend'), s.out('shop/client', 'shop/recommender'), s.into('shop/cart', 'shop/frontend')].map((v) => ({
      ports: formatPorts(v.ports),
      maybe: formatPorts(v.maybe),
      cannotTell: v.cannotTell.map((c) => ({ policy: c.policy?.name, reason: c.reason })),
    }));
  };
  const open = { ports: 'every port', maybe: '', cannotTell: [] };
  const cartFromFrontend = { ports: 'TCP 8080', maybe: '', cannotTell: [] };

  it.each<[string, CiliumPolicyObject]>([
    ['in its Valid condition', refusedInItsCondition],
    ['by a check netatlas repeats', refusedByACheck],
  ])('cannot tell what a policy Cilium refused %s after an edit lets into the pods it may select, on the side its rules name', (_case, refused) => {
    const unsure = { ports: '', maybe: 'every port', cannotTell: [{ policy: 'client-in', reason: PREVIOUS }] };
    expect(calls(withCilium(CILIUM, atGeneration(refused, 2)))).toStrictEqual([unsure, unsure, open, cartFromFrontend]);
  });

  it.each<[string, CiliumPolicyObject]>([
    ['in its Valid condition', refusedInItsCondition],
    ['by a check netatlas repeats', refusedByACheck],
  ])('does nothing with a policy Cilium refused %s in its first version, or whose generation is not written', (_case, refused) => {
    expect([calls(withCilium(CILIUM, atGeneration(refused, 1))), calls(withCilium(CILIUM, atGeneration(refused)))]).toStrictEqual([
      [open, open, open, cartFromFrontend],
      [open, open, open, cartFromFrontend],
    ]);
  });
});

/** Every workload of the Cilium cluster, by `<namespace>/<name>`. */
const WORKLOADS = [
  'ingress/gateway',
  'shop/frontend',
  'shop/cart',
  'shop/recommender',
  'payments/api',
  'payments/postgres',
  'kube-system/coredns',
  'shop/client',
  'legacy/client',
  'legacy/cart',
];

/** The two sides of calls in `r`, workloads named `<namespace>/<name>`. */
const sidesOf = (r: ClusterResources) => {
  const e = networkEvaluator(r);
  return {
    out: (from: string, to: string): SideVerdict => e.egress(classIn(r, from), classIn(r, to)),
    into: (to: string, from: string): SideVerdict => e.ingress(classIn(r, to), classIn(r, from)),
  };
};

/** The ports `to` lets in from each caller, in words: `''` for none. */
const callersOf = (r: ClusterResources, to: string, callers: readonly string[]) => {
  const s = sidesOf(r);
  return callers.map((from) => formatPorts(s.into(to, from).ports));
};

/** Cart open both ways: the cluster without its NetworkPolicy, so that a Cilium policy alone decides cart's ingress. */
const cartOpen = () => withoutNetworkPolicies(CILIUM, 'cart-allow');

describe('Cilium rules beside NetworkPolicies: endpoints as peers', () => {
  it("reaches only the endpoints of the policy's own namespace from a namespaced rule, unless its selector names another namespace", () => {
    const clientOut = (to: LabelSelector) =>
      withCilium(CILIUM, cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toEndpoints: [to], toPorts: [port(8080)] }] } }));
    const toCarts = (r: ClusterResources) => {
      const s = sidesOf(r);
      return ['shop/cart', 'legacy/cart'].map((to) => formatPorts(s.out('shop/client', to).ports));
    };
    expect([
      toCarts(CILIUM),
      toCarts(clientOut(app('cart'))),
      toCarts(clientOut({ matchLabels: { app: 'cart', 'k8s:io.kubernetes.pod.namespace': 'legacy' } })),
    ]).toStrictEqual([
      ['every port', 'every port'],
      ['TCP 8080', ''],
      ['', 'TCP 8080'],
    ]);
  });

  it("reads an empty endpoint selector as every pod of the policy's namespace, and as every pod of the cluster in a cluster-wide policy", () => {
    const rule: CiliumRule = { endpointSelector: app('client'), egress: [{ toEndpoints: [{}], toPorts: [port(8080)] }] };
    const fromClient = (r: ClusterResources) => {
      const s = sidesOf(r);
      return Object.fromEntries(WORKLOADS.map((to) => [to, formatPorts(s.out('shop/client', to).ports)]));
    };
    /** Each workload of the cluster with `inShop` for those of namespace shop and `elsewhere` for the others. */
    const byNamespace = (inShop: string, elsewhere: string) => Object.fromEntries(WORKLOADS.map((w) => [w, w.startsWith('shop/') ? inShop : elsewhere]));
    expect([
      fromClient(CILIUM),
      fromClient(withCilium(CILIUM, cnp('shop', 'client-out', { spec: rule }))),
      fromClient(withCilium(CILIUM, ccnp('client-out', { spec: rule }))),
    ]).toStrictEqual([byNamespace('every port', 'every port'), byNamespace('TCP 8080', ''), byNamespace('TCP 8080', 'TCP 8080')]);
  });

  // A NetworkPolicy to every namespace's pods is read the same way: such a rule restricts nothing among the cluster's pods.
  it('counts a cluster-wide rule to every pod as letting every pod through, and a namespaced one to its own namespace not', () => {
    const rule: CiliumRule = { endpointSelector: app('client'), egress: [{ toEndpoints: [{}], toPorts: [port(8080)] }] };
    const allowAll = (p: CiliumPolicyObject) => [...evaluateNetwork(withCilium(CILIUM, p)).allowAll].sort();
    expect([allowAll(cnp('shop', 'client-out', { spec: rule })), allowAll(ccnp('client-out', { spec: rule }))]).toStrictEqual([
      [],
      ['legacy/Deployment/client', 'shop/Deployment/client'],
    ]);
  });
});

describe('Cilium rules beside NetworkPolicies: empty and missing peers', () => {
  it('lets no caller in through an empty list of endpoints', () => {
    const emptyList = withCilium(cartOpen(), cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [] }] } }));
    const callers = ['shop/frontend', 'shop/client', 'legacy/client'];
    expect([callersOf(cartOpen(), 'shop/cart', callers), callersOf(emptyList, 'shop/cart', callers)]).toStrictEqual([
      ['every port', 'every port', 'every port'],
      ['', '', ''],
    ]);
  });

  // Such a rule lets in every peer, in the cluster or outside it, so the map marks the workload instead of drawing lines.
  it('lets every caller in on its ports through an ingress rule that names ports and no peer, shown as a mark and not as a line from outside', () => {
    const anyPeer = withCilium(cartOpen(), cnp('shop', 'cart-any', { spec: { endpointSelector: app('cart'), ingress: [{ toPorts: [port(8080)] }] } }));
    const marks = (r: ClusterResources) => {
      const n = evaluateNetwork(r);
      return {
        anyPeer: n.anyPeer.map((m) => ({ workload: m.workload, side: m.side, ports: formatPorts(m.ports) })),
        linesFromOutside: n.edges.filter((e) => e.from === OUTSIDE && e.to === 'shop/Deployment/cart').length,
      };
    };
    expect([marks(cartOpen()), marks(anyPeer), callersOf(anyPeer, 'shop/cart', ['shop/frontend', 'legacy/client'])]).toStrictEqual([
      { anyPeer: [], linesFromOutside: 0 },
      { anyPeer: [{ workload: 'shop/Deployment/cart', side: 'ingress', ports: 'TCP 8080' }], linesFromOutside: 0 },
      ['TCP 8080', 'TCP 8080'],
    ]);
  });

  // Cilium makes an entry select nothing only for an empty list of endpoints, nodes, entities, CIDRs or CIDR sets
  // (pkg/policy/utils/parserules.go:156-165 at v1.20.5). An empty list of names, Services or groups leaves the entry with
  // no peer (:95-100), and an entry with ports and no peer is every peer (pkg/policy/l4.go:1027-1033).
  it.each<[string, object, string]>([
    ['toFQDNs', { toFQDNs: [] }, 'TCP 8080'],
    ['toServices', { toServices: [] }, 'TCP 8080'],
    ['toGroups', { toGroups: [] }, 'TCP 8080'],
    ['toEndpoints', { toEndpoints: [] }, ''],
    ['toEntities', { toEntities: [] }, ''],
    ['toCIDR', { toCIDR: [] }, ''],
    ['toCIDRSet', { toCIDRSet: [] }, ''],
    ['toNodes', { toNodes: [] }, ''],
  ])('lets client out on its ports to every pod, or to none, through an empty %s beside them', (_case, peers, ports) => {
    const r = clientOut(CILIUM, { ...peers, toPorts: [port(8080)] } as CiliumEgressRule);
    expect(['shop/cart', 'legacy/cart', 'payments/api'].map((to) => clientTo(r, to))).toStrictEqual(['shop/cart', 'legacy/cart', 'payments/api'].map(() => ({ ports, maybe: '', cannotTell: [] })));
  });

  it('lets every caller into recommender on its ports through an empty fromGroups beside them', () => {
    const r = withCilium(CILIUM, validated(cnp('shop', 'recommender-in', { spec: { endpointSelector: app('recommender'), ingress: [{ fromGroups: [], toPorts: [port(8080)] } as CiliumIngressRule] } })));
    expect(callersOf(r, 'shop/recommender', ['shop/frontend', 'legacy/client'])).toStrictEqual(['TCP 8080', 'TCP 8080']);
  });

  // Cilium joins an entry's ICMP types into its ports, so with no peer field the entry is every peer (pkg/policy/utils/
  // parserules.go and pkg/policy/l4.go:1031 at v1.20.5), as one with ports and no peer is.
  it('lets every peer through an entry that allows only ICMP types and names no peer, and only its peers through one that names them', () => {
    const peersOf = (entry: CiliumIngressRule) => {
      const r = withCilium(CILIUM, validated(cnp('shop', 'client-ping', { spec: { endpointSelector: app('client'), ingress: [entry] } })));
      return ciliumEntries(r, checksOf(r))
        .filter((e) => e.policy.name === 'client-ping')
        .map((e) => [e.peer({ class: classIn(r, 'shop/recommender') }), e.peer({ address: '203.0.113.7' }), e.peer({ outside: true })]);
    };
    const icmps = [{ fields: [{ type: 8 }] }];
    expect([peersOf({ icmps }), peersOf({ fromEndpoints: [app('frontend')], icmps })]).toStrictEqual([[['yes', 'yes', 'yes']], [['no', 'no', 'no']]]);
  });

  it('restricts the egress of a rule that holds one empty entry, which lets nothing out', () => {
    const emptyEntry = withCilium(CILIUM, cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{}] } }));
    const toCart = (r: ClusterResources) => {
      const v = sidesOf(r).out('shop/client', 'shop/cart');
      return { restricted: v.restricted, ports: formatPorts(v.ports) };
    };
    expect([toCart(CILIUM), toCart(emptyEntry)]).toStrictEqual([
      { restricted: false, ports: 'every port' },
      { restricted: true, ports: '' },
    ]);
  });
});

describe('Cilium rules beside NetworkPolicies: ports', () => {
  it('lets every caller into recommender on every port while no policy selects it', () => {
    expect(callersOf(CILIUM, 'shop/recommender', ['shop/client', 'shop/frontend'])).toStrictEqual(['every port', 'every port']);
  });

  // The rule lets client in alone, so frontend shows that the rule restricts recommender's ingress.
  it.each<[string, CiliumPortProtocol, string]>([
    ['any protocol on one port', { port: '53', protocol: 'ANY' }, 'TCP 53, UDP 53, SCTP 53'],
    ['no protocol on one port', { port: '53' }, 'TCP 53, UDP 53, SCTP 53'],
    ['TCP on one port', { port: '53', protocol: 'TCP' }, 'TCP 53'],
    ['TCP on a range up to endPort', { port: '8080', endPort: 8090, protocol: 'TCP' }, 'TCP 8080-8090'],
    ['port 0 with any protocol', { port: '0', protocol: 'ANY' }, 'every port'],
    ['port 0 with TCP', { port: '0', protocol: 'TCP' }, 'every TCP port'],
  ])('lets client into recommender on %s, and frontend on none', (_case, ports, expected) => {
    const r = withCilium(CILIUM, cnp('shop', 'recommender-in', { spec: { endpointSelector: app('recommender'), ingress: [{ fromEndpoints: [app('client')], toPorts: [{ ports: [ports] }] }] } }));
    expect(callersOf(r, 'shop/recommender', ['shop/client', 'shop/frontend'])).toStrictEqual([expected, '']);
  });
});

describe('Cilium rules beside NetworkPolicies: deny and default deny', () => {
  it('refuses every caller when a rule holds only a deny, and only the callers the deny names when the rule turns default deny off', () => {
    const denyOnly = (more: Partial<CiliumRule>) =>
      withCilium(CILIUM, cnp('shop', 'recommender-deny-only', { spec: { endpointSelector: app('recommender'), ingressDeny: [{ fromEndpoints: [app('frontend')] }], ...more } }));
    const callers = ['shop/frontend', 'shop/client', 'shop/cart'];
    expect([
      callersOf(CILIUM, 'shop/recommender', callers),
      callersOf(denyOnly({}), 'shop/recommender', callers),
      callersOf(denyOnly({ enableDefaultDeny: { ingress: false } }), 'shop/recommender', callers),
    ]).toStrictEqual([
      ['every port', 'every port', 'every port'],
      ['', '', ''],
      ['', 'every port', 'every port'],
    ]);
  });

  // Allows add up whether or not their rule asks for default deny; it only takes one rule that asks to restrict the side.
  it('leaves a side open when only rules that turn default deny off select it, and restricts it to what every rule allows once one rule asks for default deny', () => {
    const openIn = cnp('shop', 'cart-open-in', {
      specs: [
        { endpointSelector: app('cart'), enableDefaultDeny: { ingress: false }, ingress: [{ fromEndpoints: [app('frontend')], toPorts: [port(8080)] }] },
        { endpointSelector: app('cart'), enableDefaultDeny: { ingress: false }, ingress: [{ fromEndpoints: [app('recommender')], toPorts: [port(9090)] }] },
      ],
    });
    const clientIn = cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('client')], toPorts: [port(8080)] }] } });
    const callers = ['shop/frontend', 'shop/recommender', 'shop/client', 'legacy/client'];
    expect([
      callersOf(withCilium(cartOpen(), openIn), 'shop/cart', callers),
      callersOf(withCilium(cartOpen(), openIn, clientIn), 'shop/cart', callers),
    ]).toStrictEqual([
      ['every port', 'every port', 'every port', 'every port'],
      ['TCP 8080', 'TCP 9090', 'TCP 8080', ''],
    ]);
  });
});

describe('Cilium rules beside NetworkPolicies: fields netatlas does not know', () => {
  it('cannot tell what a rule lets through when it names a field netatlas does not know, and says which', () => {
    const clientOut = (entry: CiliumEgressRule) => withCilium(CILIUM, cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [entry] } }));
    const toCart = (r: ClusterResources) => {
      const v = sidesOf(r).out('shop/client', 'shop/cart');
      return { ports: formatPorts(v.ports), maybe: formatPorts(v.maybe), cannotTell: v.cannotTell.map((c) => ({ policy: c.policy?.name, reason: c.reason })) };
    };
    expect([toCart(clientOut({ toFoo: [] })), toCart(clientOut({}))]).toStrictEqual([
      { ports: '', maybe: 'every port', cannotTell: [{ policy: 'client-out', reason: 'it uses toFoo, which netatlas does not know' }] },
      { ports: '', maybe: '', cannotTell: [] },
    ]);
  });

  // A field Cilium adds later anywhere inside a rule may change whom the entry lets through, as one beside its peers may.
  // The entry may then let client out to cart on its own ports, every port where it names none.
  it.each<[string, object, string, object, { ports: string; maybe: string; cannotTell: readonly unknown[] }]>([
    [
      'a rule on requests',
      { toEndpoints: [app('cart')], toPorts: [{ ...port(8080), rules: { http: [{ method: 'GET', futureMatch: 'x' }] } }] },
      'TCP 8080',
      { toEndpoints: [app('cart')], toPorts: [{ ...port(8080), rules: { http: [{ method: 'GET' }] } }] },
      { ports: 'TCP 8080', maybe: '', cannotTell: [] },
    ],
    ['an item of a CIDR set', { toCIDRSet: [{ cidr: '203.0.113.0/24', futureMatch: 'x' }] }, 'every port', { toCIDRSet: [{ cidr: '203.0.113.0/24' }] }, SURE_NONE],
    [
      'a Service',
      { toServices: [{ k8sService: { serviceName: 'api', namespace: 'payments', futureMatch: 'x' } }] },
      'every port',
      { toServices: [{ k8sService: { serviceName: 'api', namespace: 'payments' } }] },
      SURE_NONE,
    ],
    [
      'an endpoint selector',
      { toEndpoints: [{ matchLabels: { app: 'cart' }, futureMatch: 'x' }] },
      'every port',
      { toEndpoints: [app('cart')] },
      { ports: 'every port', maybe: '', cannotTell: [] },
    ],
  ])('cannot tell what an entry lets client out to when %s inside it holds a field netatlas does not know', (_case, withField, maybe, without, expected) => {
    const unknown = [{ policy: 'client-out', reason: 'it uses futureMatch, which netatlas does not know' }];
    const toCart = (entry: object) => clientTo(clientOut(CILIUM, entry as CiliumEgressRule), 'shop/cart');
    expect([toCart(withField), toCart(without)]).toStrictEqual([{ ports: '', maybe, cannotTell: unknown }, expected]);
  });
});

// Cilium's operator writes in the Valid condition whether it took a policy, and its agent checks more than netatlas
// repeats: ICMP rules need a setting netatlas does not read, and rules on requests, DNS names and address ranges have
// checks of their own (pkg/policy/api/rule_validation.go at v1.20.5). Until the condition is written, every agent may
// refuse such a policy, so netatlas cannot tell that it does anything.
describe('Cilium policies its operator has not judged yet', () => {
  const notJudged = (what: string) => `Cilium has not said whether it takes it, and netatlas does not check its ${what} as Cilium does`;

  it.each<[string, CiliumEgressRule]>([
    ['ICMP rules', { toEndpoints: [app('cart')], icmps: [{ fields: [{ type: 8 }] }] }],
    ['rules on requests', { toEndpoints: [app('cart')], toPorts: [{ ...port(8080), rules: { http: [{ method: 'GET', path: '/' }] } }] }],
    ['DNS names', { toFQDNs: [{ matchName: 'api.example.com' }], toPorts: [port(443)] }],
    ['address ranges', { toCIDR: ['203.0.113.0/24'] }],
  ])('cannot tell what a policy with %s and no Valid condition lets client out to, and evaluates it once Cilium marks it valid', (what, entry) => {
    const policy = cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [entry] } });
    expect([clientTo(withCilium(CILIUM, policy), 'shop/recommender'), clientTo(withCilium(CILIUM, validated(policy)), 'shop/recommender')]).toStrictEqual([
      { ports: '', maybe: 'every port', cannotTell: [{ policy: 'client-out', reason: notJudged(what) }] },
      SURE_NONE,
    ]);
  });

  // Nothing in such a policy rests on a check netatlas does not repeat, so its Valid condition changes nothing.
  it('evaluates a policy with no Valid condition that uses none of those fields', () => {
    const policy = cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toEndpoints: [app('cart')], toPorts: [port(8080)] }] } });
    expect([clientTo(withCilium(CILIUM, policy), 'shop/recommender'), clientTo(withCilium(CILIUM, policy), 'shop/cart')]).toStrictEqual([
      SURE_NONE,
      { ports: 'TCP 8080', maybe: '', cannotTell: [] },
    ]);
  });
});

describe("Cilium's settings", () => {
  it("says in one sentence that it cannot read Cilium's settings", () => {
    expect(SETTINGS_REASON).toBe("netatlas cannot read Cilium's settings");
  });

  // Where the cluster's policies are enforced as written, no setting changes a verdict, so the settings need not be read.
  it.each<[string, () => ClusterResources, unknown]>([
    ['a cluster where Cilium enforces in its default mode', () => CILIUM, { mode: 'default' }],
    ['a cluster that does not run Cilium', () => SHOP, { mode: 'default' }],
    ["a cluster that serves Cilium's kinds where no Cilium agent runs", () => withoutCiliumAgent(CILIUM), { mode: 'default' }],
    ["a cluster whose Cilium agent runs while the cluster does not serve Cilium's kinds", () => withoutCiliumKinds(CILIUM), { mode: 'default' }],
    ["a cluster whose Cilium settings netatlas's role may not read", () => withSettings(CILIUM, { state: 'forbidden' }), { mode: 'unknown', reason: "netatlas cannot read Cilium's settings" }],
    ['a cluster with no Cilium settings ConfigMap', () => withSettings(CILIUM, { state: 'missing' }), { mode: 'unknown', reason: "netatlas cannot read Cilium's settings" }],
    ['a cluster whose Cilium settings hold a value Cilium would not take', () => withSettings(CILIUM, { state: 'unparsable' }), { mode: 'unknown', reason: "netatlas cannot read Cilium's settings" }],
    ["a cluster whose Cilium agent's own flags set what the ConfigMap says", () => withSettings(CILIUM, { state: 'overridden' }), { mode: 'unknown', reason: "netatlas cannot read Cilium's settings" }],
    ["a cluster that serves Cilium's kinds where netatlas may not read DaemonSets", () => withDaemonSetsForbidden(CILIUM), { mode: 'unknown', reason: "netatlas cannot read Cilium's settings" }],
  ])('enforces %s as follows', (_case, cluster, expected) => {
    expect(enforcementOf(cluster())).toStrictEqual(expected);
  });

  it.each<[string, Partial<Extract<CiliumSettings, { state: 'found' }>>, string]>([
    ['always enforcing', { mode: 'always' }, 'always'],
    ['never enforcing', { mode: 'never' }, 'off'],
    ['in audit mode', { audit: true }, 'off'],
  ])('reads Cilium %s', (_case, change, mode) => {
    expect(enforcementOf(withSettings(CILIUM, change)).mode).toBe(mode);
  });

  // With the settings unread, Cilium's checks are taken at Cilium's own defaults.
  it.each<[string, Exclude<CiliumSettings, { state: 'found' }>['state']]>([
    ["netatlas's role may not read them", 'forbidden'],
    ['their ConfigMap is missing', 'missing'],
    ['they hold a value Cilium would not take', 'unparsable'],
    ["the agent's own flags set them", 'overridden'],
    ["the cluster does not serve Cilium's kinds", 'not-installed'],
  ])("checks Cilium's policies with Cilium's defaults when its settings cannot be read because %s", (_case, state) => {
    expect(checksOf(withSettings(CILIUM, { state }))).toStrictEqual({ l7Proxy: true, nodeSelectorLabels: false });
  });

  it("checks Cilium's policies with the settings Cilium's checks read", () => {
    expect([checksOf(CILIUM), checksOf(withSettings(CILIUM, { l7Proxy: false, nodeSelectorLabels: true }))]).toStrictEqual([
      { l7Proxy: true, nodeSelectorLabels: false },
      { l7Proxy: false, nodeSelectorLabels: true },
    ]);
  });

  it.each<[string, () => ClusterResources, string]>([
    ['enforced where Cilium enforces in its default mode', () => CILIUM, 'yes'],
    ['never enforced in mode never', () => withSettings(CILIUM, { mode: 'never' }), 'never'],
    ['audited in audit mode', () => withSettings(CILIUM, { audit: true }), 'audit'],
    ['not enforced where no Cilium agent runs', () => withoutCiliumAgent(CILIUM), 'no-agent'],
    ['unknown where netatlas may not read DaemonSets', () => withDaemonSetsForbidden(CILIUM), 'unknown'],
    ["unknown where netatlas's role may not read Cilium's settings", () => withSettings(CILIUM, { state: 'forbidden' }), 'unknown'],
    ["unknown where Cilium's settings ConfigMap is missing", () => withSettings(CILIUM, { state: 'missing' }), 'unknown'],
    ["unknown where Cilium's settings hold a value Cilium would not take", () => withSettings(CILIUM, { state: 'unparsable' }), 'unknown'],
    ["unknown where the agent's own flags set Cilium's settings", () => withSettings(CILIUM, { state: 'overridden' }), 'unknown'],
    // Nothing is enforced either way, and never is the stronger statement.
    ['never enforced in mode never with audit mode on too', () => withSettings(CILIUM, { mode: 'never', audit: true }), 'never'],
    ["not enforced where the cluster does not serve Cilium's kinds", () => withoutCiliumKinds(CILIUM), 'no-agent'],
  ])("reads Cilium's policies as %s", (_case, cluster, expected) => {
    expect(ciliumEnforced(cluster())).toBe(expected);
  });
});

// Cilium's agent may run under another name, as in a managed dataplane, so a
// cluster whose Cilium kinds hold an object while netatlas found no agent may enforce it. One that holds none shows
// nothing of Cilium, whatever runs there.
describe('Cilium policies where netatlas found no Cilium agent it knows', () => {
  const NO_AGENT = "netatlas found no Cilium agent it knows, so it cannot tell whether Cilium's policies are enforced";
  const clientIn = cnp('shop', 'client-in', { spec: { endpointSelector: app('client'), ingress: [{ fromEndpoints: [app('frontend')] }] } });
  /** CILIUM with another enforcer found, or none, and Cilium's settings found as they are. */
  const enforcedBy = (enforcer: ClusterResources['enforcer']): ClusterResources => ({ ...CILIUM, enforcer });

  it.each<[string, () => ClusterResources, ReturnType<typeof ciliumAgent>]>([
    ['Cilium found', () => CILIUM, 'runs'],
    ['Calico found and a Cilium policy', () => withCilium(withoutCiliumAgent(CILIUM), clientIn), 'unknown'],
    ['no enforcer found and a Cilium policy', () => withCilium(enforcedBy(null), clientIn), 'unknown'],
    ['Calico found and no Cilium policy', () => withoutCiliumAgent(CILIUM), 'none'],
    ['no enforcer found and no Cilium policy', () => enforcedBy(null), 'none'],
    ["DaemonSets the role may not read and no Cilium policy", () => withDaemonSetsForbidden(CILIUM), 'unknown'],
    ["a cluster that does not serve Cilium's kinds", () => withoutCiliumKinds(CILIUM), 'none'],
  ])("reads whether Cilium's agent runs in a cluster with %s", (_case, cluster, expected) => {
    expect(ciliumAgent(cluster())).toBe(expected);
  });

  it('cannot tell whether Cilium enforces a policy where netatlas found no agent it knows, whatever else enforces', () => {
    expect([
      [enforcementOf(withCilium(withoutCiliumAgent(CILIUM), clientIn)), ciliumEnforced(withCilium(withoutCiliumAgent(CILIUM), clientIn))],
      [enforcementOf(withCilium(enforcedBy('Calico'), clientIn)), ciliumEnforced(withCilium(enforcedBy('Calico'), clientIn))],
    ]).toStrictEqual([
      [{ mode: 'unknown', reason: NO_AGENT }, 'unknown'],
      [{ mode: 'unknown', reason: NO_AGENT }, 'unknown'],
    ]);
  });

  // If the agent runs, client-in lets only frontend in; if it does not, every caller gets in on every port.
  it('cannot tell whether a caller client-in does not name gets into client, and is sure of frontend, which every case lets in', () => {
    const r = withCilium(enforcedBy('Calico'), clientIn);
    const into = (from: string) => {
      const v = sidesOf(r).into('shop/client', from);
      return { ports: formatPorts(v.ports), maybe: formatPorts(v.maybe), cannotTell: v.cannotTell.map((c) => ({ policy: c.policy?.name, reason: c.reason })) };
    };
    expect([into('shop/recommender'), into('shop/frontend')]).toStrictEqual([
      { ports: '', maybe: 'every port', cannotTell: [{ policy: undefined, reason: NO_AGENT }] },
      { ports: 'every port', maybe: '', cannotTell: [{ policy: undefined, reason: NO_AGENT }] },
    ]);
  });
});

describe("what Cilium's selectors see of a pod", () => {
  /** What a selector holding these labels says of each workload's one class in `r`. */
  const seenBy = (r: ClusterResources, matchLabels: Record<string, string>, workloads: readonly string[]) =>
    workloads.map((w) => matchesCilium({ matchLabels }, labelView(classIn(r, w), r)));

  // Cilium reads a key written with k8s:, any: or no prefix as the same label. A reserved: key is no label of a pod's own:
  // it names an entity, which the rows on reserved: selectors among the entities pin.
  it.each<[string, Record<string, string>, readonly Holds[]]>([
    ['a label with the k8s: prefix', { 'k8s:app': 'cart' }, ['yes', 'no', 'yes']],
    ['a label with the any: prefix', { 'any:app': 'cart' }, ['yes', 'no', 'yes']],
    ['a label with no prefix', { app: 'cart' }, ['yes', 'no', 'yes']],
    ['the service account', { 'io.cilium.k8s.policy.serviceaccount': 'cart' }, ['yes', 'no', 'yes']],
    ['the namespace, with the k8s: prefix', { 'k8s:io.kubernetes.pod.namespace': 'legacy' }, ['no', 'no', 'yes']],
    ['the namespace, with no prefix', { 'io.kubernetes.pod.namespace': 'legacy' }, ['no', 'no', 'yes']],
    ["a cluster other than Cilium's own", { 'io.cilium.k8s.policy.cluster': 'prod' }, ['no', 'no', 'no']],
  ])("sees %s on shop's cart, shop's frontend and legacy's cart as follows", (_case, matchLabels, expected) => {
    expect(seenBy(CILIUM, matchLabels, ['shop/cart', 'shop/frontend', 'legacy/cart'])).toStrictEqual(expected);
  });

  it("sees the labels of a pod's namespace and the name Cilium's settings give the cluster", () => {
    const team = { 'io.cilium.k8s.namespace.labels.team': 'a' }, cluster = { 'io.cilium.k8s.policy.cluster': 'prod' };
    expect([
      seenBy(withNamespaceLabels(CILIUM, 'shop', { team: 'a' }), team, ['shop/cart', 'legacy/cart']),
      seenBy(CILIUM, team, ['shop/cart', 'legacy/cart']),
      seenBy(withSettings(CILIUM, { clusterName: 'prod' }), cluster, ['shop/cart', 'legacy/cart']),
      seenBy(CILIUM, cluster, ['shop/cart', 'legacy/cart']),
    ]).toStrictEqual([
      ['yes', 'no'],
      ['no', 'no'],
      ['yes', 'yes'],
      ['no', 'no'],
    ]);
  });

  it("does not see a label Cilium's default filter leaves out, such as the name a StatefulSet gives each of its pods", () => {
    const r = withDb(CILIUM);
    const db = podClasses(r.pods).find((c) => c.workloadId === 'shop/StatefulSet/db');
    if (!db) throw new Error('no class of db');
    expect([
      matchesCilium({ matchLabels: { 'statefulset.kubernetes.io/pod-name': 'db-0' } }, labelView(db, r)),
      matchesCilium({ matchLabels: { app: 'db' } }, labelView(db, r)),
    ]).toStrictEqual(['no', 'yes']);
  });

  // Cilium may then leave any label out, except those it always keeps: the namespace, its labels, the service account and
  // the cluster.
  it("cannot tell whether a selector on a pod's own label holds when Cilium's settings set their own label filter", () => {
    const own = withSettings(CILIUM, { customLabels: true });
    const keys: Labels[] = [{ app: 'cart' }, { 'io.kubernetes.pod.namespace': 'shop' }, { 'io.cilium.k8s.policy.serviceaccount': 'cart' }];
    const seen = (r: ClusterResources) => keys.map((matchLabels) => matchesCilium({ matchLabels }, labelView(classIn(r, 'shop/cart'), r)));
    expect([seen(own), seen(CILIUM)]).toStrictEqual([
      ['cannot-tell', 'yes', 'yes'],
      ['yes', 'yes', 'yes'],
    ]);
  });

  it('cannot tell whether a selector holds when its key names a source of labels netatlas does not know', () => {
    expect([seenBy(CILIUM, { 'container:app': 'cart' }, ['shop/cart']), seenBy(CILIUM, { 'k8s:app': 'cart' }, ['shop/cart'])]).toStrictEqual([['cannot-tell'], ['yes']]);
  });

  /** Recommender's ingress from frontend under one Cilium policy that selects recommender by `endpointSelector`. */
  const recommenderFromFrontend = (r: ClusterResources, endpointSelector: LabelSelector) => {
    const p = cnp('shop', 'recommender-in', {
      spec: { endpointSelector, ingress: [{ fromEndpoints: [{ matchLabels: { 'io.kubernetes.pod.namespace': 'shop' } }], toPorts: [port(8080)] }] },
    });
    const v = sidesOf(withCilium(r, p)).into('shop/recommender', 'shop/frontend');
    return { ports: formatPorts(v.ports), maybe: formatPorts(v.maybe), cannotTell: v.cannotTell.map((c) => ({ policy: c.policy?.name, reason: c.reason })) };
  };

  it("says why it cannot tell: Cilium's own label filter, or a source of labels netatlas does not know", () => {
    expect([
      recommenderFromFrontend(withSettings(CILIUM, { customLabels: true }), app('recommender')),
      recommenderFromFrontend(CILIUM, { matchLabels: { 'container:app': 'recommender' } }),
      recommenderFromFrontend(CILIUM, app('recommender')),
    ]).toStrictEqual([
      {
        ports: '',
        maybe: 'every port',
        cannotTell: [{ policy: 'recommender-in', reason: "Cilium's settings change which labels its selectors see, and netatlas does not read that list" }],
      },
      { ports: '', maybe: 'every port', cannotTell: [{ policy: 'recommender-in', reason: 'it uses container:, which netatlas does not know' }] },
      { ports: 'TCP 8080', maybe: '', cannotTell: [] },
    ]);
  });

  // Cilium sees a pod on the host network as its node, which a rule's endpointSelector never selects.
  it("leaves cart's pods on the host network unrestricted by a Cilium rule that restricts its other pods", () => {
    const cartIn = cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('client')], toPorts: [port(8080)] }] } });
    const r = withCilium(withHostNetwork(cartOpen(), 'cart-6d5f7c9b8-4xkqz'), cartIn), e = networkEvaluator(r), frontend = classIn(r, 'shop/frontend');
    expect([true, false].map((hostNetwork) => e.ingress(hostNetworkClassIn(r, 'shop/cart', hostNetwork), frontend).restricted)).toStrictEqual([false, true]);
  });
});

/**
 * `r` with client's egress under one Cilium rule holding this one entry, which Cilium's operator marked as taken: the
 * rows that use it evaluate the entry's fields, whatever checks of them netatlas does not repeat.
 */
const clientOut = (r: ClusterResources, entry: CiliumEgressRule) => withCilium(r, validated(cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [entry] } })));

/** An address rule as a person reads it: its ports in words and its policy by name, its other fields as they are. */
const readableRule = ({ ports, via, ...rest }: AddressRule) => ({ ...rest, ports: formatPorts(ports), ...(via && { via: via.name }) });

/** The address rules of a workload's egress, as a person reads them, or 'any'. */
const addressesOf = (r: ClusterResources, workload: string) => {
  const rules = networkEvaluator(r).addresses(classIn(r, workload));
  return rules === 'any' ? rules : rules.map(readableRule);
};

/** The lines a workload's egress draws: from, to, ports in words and the peer's text. */
const linesFrom = (r: ClusterResources, workload: string) =>
  evaluateNetwork(r)
    .edges.filter((e) => e.from === `${workload.split('/')[0]}/Deployment/${workload.split('/')[1]}`)
    .map((e) => [e.from, e.to, formatPorts(e.ports), e.peer ?? '']);

/** Each workload of the Cilium cluster with `ports`. */
const everyWorkload = (ports: string) => Object.fromEntries(WORKLOADS.map((w) => [w, ports]));

const HOST_NETWORK = "shop / node-agent uses the node's network, and netatlas does not know which node it runs on";

describe('Cilium rules beside NetworkPolicies: entities', () => {
  it('draws a line to the Internet for the entity world, which matches no pod', () => {
    const r = clientOut(CILIUM, { toEntities: ['world'], toPorts: [port(8080)] });
    expect([linesFrom(r, 'shop/client'), formatPorts(sidesOf(r).out('shop/client', 'shop/cart').ports), linesFrom(CILIUM, 'shop/client')]).toStrictEqual([
      [['shop/Deployment/client', 'outside', 'TCP 8080', 'world']],
      '',
      [],
    ]);
  });

  it.each<[string, readonly string[]]>([
    ['world', ['0.0.0.0/0', '::/0']],
    ['world-ipv4', ['0.0.0.0/0']],
    ['world-ipv6', ['::/0']],
  ])('lets client out to every address of its families through the entity %s', (entity, blocks) => {
    const rules = addressesOf(clientOut(CILIUM, { toEntities: [entity] }), 'shop/client');
    expect(rules === 'any' ? rules : rules.map((a) => a.block?.cidr ?? null)).toStrictEqual(blocks);
  });

  it.each(['cluster', 'cluster-mesh'])('lets every pod into cart on every port through the entity %s, which lets every pod through', (entity) => {
    const into = (r: ClusterResources) => ({
      callers: Object.fromEntries(WORKLOADS.map((w) => [w, formatPorts(sidesOf(r).into('shop/cart', w).ports)])),
      allowAll: evaluateNetwork(r).allowAll.has('shop/Deployment/cart'),
    });
    const r = withCilium(CILIUM, cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEntities: [entity] }] } }));
    expect([into(r), into(CILIUM)]).toStrictEqual([
      { callers: everyWorkload('every port'), allowAll: true },
      { callers: { ...everyWorkload(''), 'shop/frontend': 'TCP 8080' }, allowAll: false },
    ]);
  });

  // all is every peer, in the cluster or outside it, so it lets any caller in, as a rule with no peer does.
  it('lets any caller into cart through the entity all, and not through cluster', () => {
    const anyCaller = (entity: string) =>
      evaluateNetwork(withCilium(CILIUM, cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEntities: [entity] }] } })))
        .anyCaller.get('shop/Deployment/cart')
        ?.map((p) => p.name) ?? null;
    expect([anyCaller('all'), anyCaller('cluster')]).toStrictEqual([['cart-in'], null]);
  });

  it.each(['host', 'remote-node', 'health', 'init', 'ingress', 'unmanaged', 'none', 'kube-apiserver'])(
    'lets no pod into recommender through the entity %s',
    (entity) => {
      const r = withCilium(CILIUM, cnp('shop', 'recommender-in', { spec: { endpointSelector: app('recommender'), ingress: [{ fromEntities: [entity] }] } }));
      const callers = (r: ClusterResources) =>
        WORKLOADS.map((w) => {
          const v = sidesOf(r).into('shop/recommender', w);
          return { ports: formatPorts(v.ports), maybe: formatPorts(v.maybe) };
        });
      expect([callers(r), callers(CILIUM)]).toStrictEqual([WORKLOADS.map(() => ({ ports: '', maybe: '' })), WORKLOADS.map(() => ({ ports: 'every port', maybe: '' }))]);
    },
  );

  // cluster holds every endpoint of the cluster, the API server among them, whose address on a managed control plane is
  // outside the pods' (layer 3 page; pkg/policy/api/entity.go:102-111 at v1.20.5); cluster-mesh holds cluster.
  it.each(['cluster', 'cluster-mesh'])('cannot tell which addresses the entity %s lets client out to, since it holds the API server', (entity) => {
    const r = clientOut(CILIUM, { toEntities: [entity] });
    expect([formatPorts(sidesOf(r).out('shop/client', 'shop/cart').ports), addressesOf(r, 'shop/client')]).toStrictEqual([
      'every port',
      [{ block: null, ports: 'every port', via: 'client-out', cannotTell: REASON.holdsApiServer(entity) }],
    ]);
  });

  // host is the local node and remote-node every other ("remote-node: Any node in any of the connected clusters other
  // than the local host", layer 3 page): netatlas knows a node's address no better than the API server's, so it cannot
  // tell which addresses they let client out to. An ordinary pod is neither, as before. Each entity is a peer of its own,
  // as world's two families are, so naming both gives a rule for each, in the order written.
  it.each<[string, readonly string[]]>([
    ['host', ['host']],
    ['remote-node', ['remote-node']],
    ['host and remote-node', ['host', 'remote-node']],
  ])('cannot tell which addresses the entities %s let client out to, since they hold nodes, and let client out to no pod', (_case, entities) => {
    const r = clientOut(CILIUM, { toEntities: [...entities] });
    expect([addressesOf(r, 'shop/client'), clientTo(r, 'shop/cart')]).toStrictEqual([
      entities.map((entity) => ({ block: null, ports: 'every port', via: 'client-out', cannotTell: REASON.holdsNodes(entity) })),
      SURE_NONE,
    ]);
  });

  // A selector whose one label is reserved:<entity> is that entity (pkg/k8s/apis/cilium.io/utils/utils.go:123-126 at v1.20.5).
  it('lets client out to every address through an endpoint selector of reserved:world alone, as through the entity world, and to no pod', () => {
    const r = clientOut(CILIUM, { toEndpoints: [{ matchLabels: { 'reserved:world': '' } }] });
    const rules = addressesOf(r, 'shop/client');
    expect([rules === 'any' ? rules : rules.map((a) => [a.block?.cidr ?? null, a.ports]), clientTo(r, 'shop/cart')]).toStrictEqual([
      [
        ['0.0.0.0/0', 'every port'],
        ['::/0', 'every port'],
      ],
      SURE_NONE,
    ]);
  });

  it('selects no pod off the node\'s network through an endpoint selector of reserved:host alone', () => {
    const r = withCilium(CILIUM, cnp('shop', 'recommender-in', { spec: { endpointSelector: app('recommender'), ingress: [{ fromEndpoints: [{ matchLabels: { 'reserved:host': '' } }] }] } }));
    expect(callersOf(r, 'shop/recommender', ['shop/frontend', 'shop/client', 'legacy/client'])).toStrictEqual(['', '', '']);
  });

  // netatlas reads a reserved: label as an entity only where it stands alone; with other labels beside it, it does not
  // evaluate what Cilium makes of it.
  it('cannot tell whom an endpoint selector selects that names a reserved: label beside other labels', () => {
    const r = withCilium(
      CILIUM,
      cnp('shop', 'recommender-in', { spec: { endpointSelector: app('recommender'), ingress: [{ fromEndpoints: [{ matchLabels: { 'reserved:host': '', app: 'frontend' } }], toPorts: [port(8080)] }] } }),
    );
    const v = sidesOf(r).into('shop/recommender', 'shop/frontend');
    expect({ ports: formatPorts(v.ports), maybe: formatPorts(v.maybe), cannotTell: v.cannotTell.map((c) => ({ policy: c.policy?.name, reason: c.reason })) }).toStrictEqual({
      ports: '',
      maybe: 'TCP 8080',
      cannotTell: [{ policy: 'recommender-in', reason: 'it names reserved:host beside other labels, which netatlas does not evaluate' }],
    });
  });

  it("cannot tell which addresses the entity kube-apiserver lets client out to, and lets client reach no pod through it", () => {
    const r = clientOut(CILIUM, { toEntities: ['kube-apiserver'] });
    expect([formatPorts(sidesOf(r).out('shop/client', 'shop/cart').ports), addressesOf(r, 'shop/client'), addressesOf(CILIUM, 'shop/client')]).toStrictEqual([
      '',
      [{ block: null, ports: 'every port', via: 'client-out', cannotTell: 'it names the API server, whose addresses netatlas does not know' }],
      'any',
    ]);
  });
});

describe('Cilium rules beside NetworkPolicies: callers on the host network', () => {
  // Such a caller has its node's identity: host on recommender's node, remote-node on any other, and netatlas does not
  // know which node either runs on.
  it.each<[string, Omit<CiliumIngressRule, 'toPorts'>, { ports: string; maybe: string; cannotTell: readonly unknown[] }]>([
    ['an endpoint selector of its labels', { fromEndpoints: [app('node-agent')] }, { ports: '', maybe: '', cannotTell: [] }],
    ['the entity host', { fromEntities: ['host'] }, { ports: '', maybe: 'TCP 8080', cannotTell: [{ policy: 'recommender-in', reason: HOST_NETWORK }] }],
    ['the entity remote-node', { fromEntities: ['remote-node'] }, { ports: '', maybe: 'TCP 8080', cannotTell: [{ policy: 'recommender-in', reason: HOST_NETWORK }] }],
    ['the entity kube-apiserver', { fromEntities: ['kube-apiserver'] }, { ports: '', maybe: 'TCP 8080', cannotTell: [{ policy: 'recommender-in', reason: HOST_NETWORK }] }],
    ['the entities host and remote-node together', { fromEntities: ['host', 'remote-node'] }, { ports: 'TCP 8080', maybe: '', cannotTell: [] }],
    // A selector whose one label is reserved:<entity> is that entity (pkg/k8s/apis/cilium.io/utils/utils.go:123-126 at v1.20.5).
    ['an endpoint selector of reserved:host alone', { fromEndpoints: [{ matchLabels: { 'reserved:host': '' } }] }, { ports: '', maybe: 'TCP 8080', cannotTell: [{ policy: 'recommender-in', reason: HOST_NETWORK }] }],
    [
      'endpoint selectors of reserved:host and of reserved:remote-node',
      { fromEndpoints: [{ matchLabels: { 'reserved:host': '' } }, { matchLabels: { 'reserved:remote-node': '' } }] },
      { ports: 'TCP 8080', maybe: '', cannotTell: [] },
    ],
    ['the entity cluster', { fromEntities: ['cluster'] }, { ports: 'TCP 8080', maybe: '', cannotTell: [] }],
    ['the entity all', { fromEntities: ['all'] }, { ports: 'TCP 8080', maybe: '', cannotTell: [] }],
    ['no peer at all', {}, { ports: 'TCP 8080', maybe: '', cannotTell: [] }],
    ['the entity world', { fromEntities: ['world'] }, { ports: '', maybe: '', cannotTell: [] }],
    ['the entity health', { fromEntities: ['health'] }, { ports: '', maybe: '', cannotTell: [] }],
  ])('judges a caller on the host network into recommender under a rule that names %s', (_case, peers, expected) => {
    // Cilium lets the node into its own pods whatever the rules say unless allow-localhost is policy, which the row below
    // pins; here it is policy, so that only the rule decides.
    const byPolicy = withSettings(withNodeAgent(CILIUM), { allowLocalhost: 'policy' });
    const r = withCilium(byPolicy, cnp('shop', 'recommender-in', { spec: { endpointSelector: app('recommender'), ingress: [{ ...peers, toPorts: [port(8080)] }] } }));
    const v = sidesOf(r).into('shop/recommender', 'shop/node-agent');
    expect({ ports: formatPorts(v.ports), maybe: formatPorts(v.maybe), cannotTell: v.cannotTell.map((c) => ({ policy: c.policy?.name, reason: c.reason })) }).toStrictEqual(expected);
  });

  // Cilium lets the node into each pod on it, also into one whose ingress a rule restricts, unless allow-localhost is
  // policy (Kubernetes page of Cilium's docs; pkg/policy/repository.go:492-494 at v1.20.5). A caller on the host network
  // has the node's identity, and netatlas does not know whether it runs on the callee's node.
  it("cannot tell whether a caller on the host network reaches a pod whose ingress a rule restricts, unless Cilium's settings leave the node to policy", () => {
    const recommenderIn = cnp('shop', 'recommender-in', { spec: { endpointSelector: app('recommender'), ingress: [{ fromEndpoints: [app('frontend')], toPorts: [port(8080)] }] } });
    const calls = (r: ClusterResources) => {
      const s = sidesOf(withCilium(r, recommenderIn));
      return [s.into('shop/recommender', 'shop/node-agent'), s.into('shop/recommender', 'shop/frontend'), s.into('shop/client', 'shop/node-agent')].map((v) => ({
        ports: formatPorts(v.ports),
        maybe: formatPorts(v.maybe),
        cannotTell: v.cannotTell.map((c) => ({ policy: c.policy?.name, reason: c.reason })),
      }));
    };
    const fromFrontend = { ports: 'TCP 8080', maybe: '', cannotTell: [] };
    const intoClient = { ports: 'every port', maybe: '', cannotTell: [] };
    expect([calls(withNodeAgent(CILIUM)), calls(withSettings(withNodeAgent(CILIUM), { allowLocalhost: 'policy' }))]).toStrictEqual([
      [{ ports: '', maybe: 'every port', cannotTell: [{ policy: undefined, reason: HOST_NETWORK }] }, fromFrontend, intoClient],
      [{ ports: '', maybe: '', cannotTell: [] }, fromFrontend, intoClient],
    ]);
  });

  // A host policy may restrict a node and so the pods on its network, which netatlas does not evaluate.
  it('cannot tell either side of a workload on the host network when the host firewall is on and a host policy exists', () => {
    const nodesIn = ccnp('nodes-in', { spec: { nodeSelector: CONTROL_PLANE, ingress: [{ fromEntities: ['cluster'] }] } });
    const sides = (r: ClusterResources) => {
      const s = sidesOf(r);
      return [s.into('shop/node-agent', 'shop/recommender'), s.out('shop/node-agent', 'shop/recommender'), s.into('shop/recommender', 'shop/frontend')].map((v) => ({
        ports: formatPorts(v.ports),
        maybe: formatPorts(v.maybe),
        reasons: v.cannotTell.map((c) => c.reason),
      }));
    };
    const open = { ports: 'every port', maybe: '', reasons: [] };
    const hostPolicy = { ports: '', maybe: 'every port', reasons: ['a host policy applies to its node, and netatlas does not evaluate host policies'] };
    expect([
      sides(withSettings(withCilium(withNodeAgent(CILIUM), nodesIn), { hostFirewall: true })),
      sides(withCilium(withNodeAgent(CILIUM), nodesIn)),
      sides(withSettings(withNodeAgent(CILIUM), { hostFirewall: true })),
    ]).toStrictEqual([
      [hostPolicy, hostPolicy, open],
      [open, open, open],
      [open, open, open],
    ]);
  });
});

// Cilium gives a pod on the host network its node's identity, and enforces nothing on a node while the host firewall is
// off, whatever the enforcement mode (pkg/policy/repository.go:398-400 at v1.20.5). With the firewall on, mode always
// restricts the node to what its host policies allow, which netatlas does not evaluate.
describe("pods on the node's network where Cilium enforces always", () => {
  const ALWAYS_ON_HOST =
    "shop / node-agent uses the node's network, which Cilium's host firewall restricts in policy enforcement mode always, and netatlas does not evaluate host policies";
  /** node-agent's two sides toward recommender, and recommender's ingress from frontend, as a person reads them. */
  const sides = (r: ClusterResources) => {
    const s = sidesOf(r);
    return [s.into('shop/node-agent', 'shop/recommender'), s.out('shop/node-agent', 'shop/recommender'), s.into('shop/recommender', 'shop/frontend')].map((v) => ({
      restricted: v.restricted,
      ports: formatPorts(v.ports),
      maybe: formatPorts(v.maybe),
      cannotTell: v.cannotTell.map((c) => ({ policy: c.policy?.name, reason: c.reason })),
    }));
  };

  it("restricts neither side of a workload on the node's network in mode always while the host firewall is off, and cannot tell either while it is on", () => {
    const open = { restricted: false, ports: 'every port', maybe: '', cannotTell: [] };
    const unsure = { restricted: false, ports: '', maybe: 'every port', cannotTell: [{ policy: undefined, reason: ALWAYS_ON_HOST }] };
    const closed = { restricted: true, ports: '', maybe: '', cannotTell: [] };
    expect([sides(withSettings(withNodeAgent(CILIUM), { mode: 'always' })), sides(withSettings(withNodeAgent(CILIUM), { mode: 'always', hostFirewall: true }))]).toStrictEqual([
      [open, open, closed],
      [unsure, unsure, closed],
    ]);
  });
});

/** Client's egress toward one workload in `r`, as a person reads it. */
const clientTo = (r: ClusterResources, to: string) => {
  const v = sidesOf(r).out('shop/client', to);
  return { ports: formatPorts(v.ports), maybe: formatPorts(v.maybe), cannotTell: v.cannotTell.map((c) => ({ policy: c.policy?.name, reason: c.reason })) };
};

const SURE_NONE = { ports: '', maybe: '', cannotTell: [] };

/** What an address rule says of each address. A rule with no block admits every one; a list of none admits none. */
const admits = (rules: ReturnType<typeof addressesOf>, addresses: readonly string[]) =>
  rules === 'any' ? 'any' : rules.map((a) => addresses.map((address) => (a.block === null ? true : blockAdmits(a.block, address))));

describe('Cilium rules beside NetworkPolicies: addresses', () => {
  it('lets client out to an address range less its exceptions, and never to a pod whose address falls inside it', () => {
    const atAddress = withPodIps(CILIUM, 'cart-6d5f7c9b8-4xkqz', ['10.244.1.5']);
    const r = clientOut(atAddress, { toCIDRSet: [{ cidr: '10.0.0.0/8', except: ['10.96.0.0/12'] }] });
    const rules = addressesOf(r, 'shop/client');
    expect([
      rules === 'any' ? rules : rules.map(({ ports, via }) => ({ ports, via })),
      admits(rules, ['10.1.2.3', '10.96.0.1']),
      formatPorts(sidesOf(r).out('shop/client', 'shop/cart').ports),
      formatPorts(sidesOf(atAddress).out('shop/client', 'shop/cart').ports),
    ]).toStrictEqual([[{ ports: 'every port', via: 'client-out' }], [[true, false]], '', 'every port']);
  });

  // Cilium then lets an address rule match nodes, and a pod on the host network has its node's address.
  it("cannot tell whether an address rule reaches a pod on the host network when Cilium's address rules match nodes", () => {
    const r = (cidrMatchNodes: boolean) => withSettings(clientOut(withNodeAgent(CILIUM), { toCIDR: ['172.18.0.0/16'] }), { cidrMatchNodes });
    expect([clientTo(r(true), 'shop/node-agent'), clientTo(r(true), 'shop/cart'), clientTo(r(false), 'shop/node-agent')]).toStrictEqual([
      { ports: '', maybe: 'every port', cannotTell: [{ policy: 'client-out', reason: HOST_NETWORK }] },
      SURE_NONE,
      SURE_NONE,
    ]);
  });

  it.each<[string, CiliumEgressRule['toCIDRSet']]>([
    ['by its name', [{ cidrGroupRef: 'partners' }]],
    ['by a selector', [{ cidrGroupSelector: { matchLabels: { team: 'partners' } } }]],
  ])('cannot tell which addresses a CiliumCIDRGroup named %s holds, and lets client reach no pod through it', (_case, toCIDRSet) => {
    const r = clientOut(CILIUM, { toCIDRSet });
    const rules = addressesOf(r, 'shop/client');
    expect([formatPorts(sidesOf(r).out('shop/client', 'shop/cart').ports), rules === 'any' ? rules : rules.map(({ ports, via, cannotTell }) => ({ ports, via, cannotTell }))]).toStrictEqual([
      '',
      [{ ports: 'every port', via: 'client-out', cannotTell: 'it names a CiliumCIDRGroup, which netatlas does not read' }],
    ]);
  });

  // A deny rule's addresses are refused, not let through, so each carries the mark of a deny.
  it('marks the address rules of an egress deny as refusing, whether it names a range or the entity world', () => {
    const toWorldDenied = withCilium(CILIUM, cnp('shop', 'client-deny', { spec: { endpointSelector: app('client'), egressDeny: [{ toEntities: ['world'], toPorts: [port(443)] }] } }));
    const denied = withCilium(CILIUM, validated(cnp('shop', 'client-deny', { spec: { endpointSelector: app('client'), egressDeny: [{ toCIDR: ['203.0.113.0/24'], toPorts: [port(443)] }] } })));
    const allowed = withCilium(CILIUM, validated(cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toCIDR: ['203.0.113.0/24'], toPorts: [port(443)] }] } })));
    const worldRules = addressesOf(toWorldDenied, 'shop/client');
    expect([
      addressesOf(denied, 'shop/client'),
      addressesOf(allowed, 'shop/client'),
      worldRules === 'any' ? worldRules : worldRules.map((a) => [a.block?.cidr ?? null, a.deny ?? false]),
    ]).toStrictEqual([
      [{ block: { cidr: '203.0.113.0/24' }, ports: 'TCP 443', via: 'client-deny', deny: true }],
      [{ block: { cidr: '203.0.113.0/24' }, ports: 'TCP 443', via: 'client-out' }],
      [
        ['0.0.0.0/0', true],
        ['::/0', true],
      ],
    ]);
  });
});

describe('Cilium rules beside NetworkPolicies: names, Services, nodes, groups', () => {
  it('restricts egress to the addresses of a name, which match no pod, and draws its line to the Internet with the name', () => {
    const r = clientOut(CILIUM, { toFQDNs: [{ matchName: 'api.example.com' }], toPorts: [port(443)] });
    const egress = (r: ClusterResources) => ({
      restricted: sidesOf(r).out('shop/client', 'shop/cart').restricted,
      toPods: Object.fromEntries(WORKLOADS.map((w) => [w, formatPorts(sidesOf(r).out('shop/client', w).ports)])),
      lines: linesFrom(r, 'shop/client'),
      marks: evaluateNetwork(r).anyPeer.filter((m) => m.workload === 'shop/Deployment/client').length,
      addresses: addressesOf(r, 'shop/client'),
    });
    expect([egress(r), egress(CILIUM)]).toStrictEqual([
      {
        restricted: true,
        toPods: everyWorkload(''),
        lines: [['shop/Deployment/client', 'outside', 'TCP 443', 'api.example.com']],
        marks: 0,
        addresses: [
          {
            block: null,
            names: ['api.example.com'],
            cannotTell: 'it allows the addresses of api.example.com, which netatlas does not resolve',
            ports: 'TCP 443',
            via: 'client-out',
          },
        ],
      },
      { restricted: false, toPods: everyWorkload('every port'), lines: [], marks: 0, addresses: 'any' },
    ]);
  });

  it("reaches the pods of a Service with a selector, in the Service's namespace", () => {
    const r = clientOut(withServices(CILIUM, service('payments', 'api', { app: 'api' })), { toServices: [{ k8sService: { serviceName: 'api', namespace: 'payments' } }] });
    expect([clientTo(r, 'payments/api'), clientTo(r, 'shop/cart')]).toStrictEqual([{ ports: 'every port', maybe: '', cannotTell: [] }, SURE_NONE]);
  });

  it("reaches the addresses of a Service without a selector, which its EndpointSlices list, and no pod", () => {
    const withLegacy = withEndpointSlices(withServices(CILIUM, legacyOf('shop', {})), endpointSlice('shop', 'legacy-x7k2p', 'legacy', [], ['203.0.113.7']));
    const r = clientOut(withLegacy, { toServices: [{ k8sService: { serviceName: 'legacy', namespace: 'shop' } }] });
    expect([admits(addressesOf(r, 'shop/client'), ['203.0.113.7', '203.0.113.8']), clientTo(r, 'shop/cart')]).toStrictEqual([[[true, false]], SURE_NONE]);
  });

  it('cannot tell which Service a rule names when it writes no namespace', () => {
    const r = clientOut(withServices(CILIUM, service('payments', 'api', { app: 'api' })), { toServices: [{ k8sService: { serviceName: 'api' } }] });
    expect(clientTo(r, 'payments/api')).toStrictEqual({
      ports: '',
      maybe: 'every port',
      cannotTell: [{ policy: 'client-out', reason: 'it names a Service without its namespace, and netatlas cannot tell which namespace Cilium reads' }],
    });
  });

  // A role that may not read Services, or the EndpointSlices that list a Service's endpoints, leaves netatlas without the
  // pods a Service stands for, so any pod may be one of them; where it reads both, a Service it does not find stands for none.
  describe('where netatlas may not read Services or EndpointSlices', () => {
    const byName = { toServices: [{ k8sService: { serviceName: 'api', namespace: 'payments' } }] };
    const bySelector = { toServices: [{ k8sServiceSelector: { selector: { matchLabels: { tier: 'backend' } }, namespace: 'payments' } }] };
    const unsure = (reason: string) => ({ ports: '', maybe: 'every port', cannotTell: [{ policy: 'client-out', reason }] });
    const toApiAndCart = (r: ClusterResources) => [clientTo(r, 'payments/api'), clientTo(r, 'shop/cart')];
    const apiService = service('payments', 'api', { app: 'api' }, { tier: 'backend' });

    it('cannot tell which pods a Service named by its name stands for when netatlas may not read Services', () => {
      const why = 'netatlas cannot read Services, so it cannot tell which pods payments/api stands for';
      expect(toApiAndCart(clientOut(withForbidden(CILIUM, 'services'), byName))).toStrictEqual([unsure(why), unsure(why)]);
    });

    it("cannot tell which pods the rule's Services stand for when netatlas may not read EndpointSlices, and reaches api's pods when it may", () => {
      const why = "netatlas cannot read Services, so it cannot tell which pods the rule's Services stand for";
      const withApi = withServices(CILIUM, apiService);
      expect([toApiAndCart(clientOut(withForbidden(withApi, 'endpointslices'), bySelector)), toApiAndCart(clientOut(withApi, bySelector))]).toStrictEqual([
        [unsure(why), unsure(why)],
        [{ ports: 'every port', maybe: '', cannotTell: [] }, SURE_NONE],
      ]);
    });

    it('reaches no pod through a Service it does not find where it may read Services and EndpointSlices', () => {
      expect([toApiAndCart(clientOut(CILIUM, byName)), toApiAndCart(clientOut(CILIUM, bySelector))]).toStrictEqual([
        [SURE_NONE, SURE_NONE],
        [SURE_NONE, SURE_NONE],
      ]);
    });
  });

  it('reaches no pod through a rule on nodes, and cannot tell whether it reaches a pod on the host network', () => {
    const r = withSettings(clientOut(withNodeAgent(CILIUM), { toNodes: [CONTROL_PLANE] }), { nodeSelectorLabels: true });
    expect([WORKLOADS.map((w) => clientTo(r, w)), clientTo(r, 'shop/node-agent')]).toStrictEqual([
      WORKLOADS.map(() => SURE_NONE),
      { ports: '', maybe: 'every port', cannotTell: [{ policy: 'client-out', reason: HOST_NETWORK }] },
    ]);
  });

  it('cannot tell which addresses AWS security groups hold, and lets client reach no pod through them', () => {
    const r = clientOut(CILIUM, { toGroups: [{ aws: { securityGroupsIds: ['sg-0a1b2c3d'] } }] });
    const rules = addressesOf(r, 'shop/client');
    expect([clientTo(r, 'shop/cart'), rules === 'any' ? rules : rules.map(({ ports, via, cannotTell }) => ({ ports, via, cannotTell }))]).toStrictEqual([
      SURE_NONE,
      [{ ports: 'every port', via: 'client-out', cannotTell: 'it names AWS security groups, which netatlas does not read' }],
    ]);
  });

  // An object that still holds them was written for an older Cilium, and the agent of 1.19 or later may not take it.
  it('cannot tell whom an object selects when one of its rules requires labels, which Cilium 1.19 and later no longer read', () => {
    const cartIn = (more: object) =>
      withCilium(cartOpen(), cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('frontend')], toPorts: [port(8080)], ...more }] } }));
    const fromFrontend = (r: ClusterResources) => {
      const v = sidesOf(r).into('shop/cart', 'shop/frontend');
      return { ports: formatPorts(v.ports), maybe: formatPorts(v.maybe), cannotTell: v.cannotTell.map((c) => ({ policy: c.policy?.name, reason: c.reason })) };
    };
    const toRequires = clientOut(CILIUM, { toEndpoints: [app('cart')], toRequires: [{ matchLabels: { app: 'x' } }] });
    expect([fromFrontend(cartIn({ fromRequires: [{ matchLabels: { app: 'x' } }] })), fromFrontend(cartIn({})), clientTo(toRequires, 'shop/cart')]).toStrictEqual([
      { ports: '', maybe: 'every port', cannotTell: [{ policy: 'cart-in', reason: 'it uses fromRequires, which Cilium 1.19 and later no longer read' }] },
      { ports: 'TCP 8080', maybe: '', cannotTell: [] },
      { ports: '', maybe: 'every port', cannotTell: [{ policy: 'client-out', reason: 'it uses toRequires, which Cilium 1.19 and later no longer read' }] },
    ]);
  });
});

/** One port by its name on TCP, as a Cilium rule writes it. */
const named = (name: string) => ({ ports: [{ port: name, protocol: 'TCP' }] });

/** A pair of calls in `r` as a person reads it: the ports both sides let through for certain, and those where only some requests pass. */
const pairOf = (r: ClusterResources, from: string, to: string) => {
  const v = networkEvaluator(r).pair(classIn(r, from), classIn(r, to));
  return { sure: formatPorts(v.sure), someRequests: formatPorts(v.someRequests) };
};

describe('Cilium rules beside NetworkPolicies: named ports, ICMP, requests and authentication', () => {
  it("resolves a named port on ingress on the pod's own ports, and on egress on each destination's", () => {
    const cartIn = withCilium(CILIUM, cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('client')], toPorts: [named('http')] }] } }));
    const apiOnHttp = withPodPorts(withPodPorts(CILIUM, 'api-6b7d9c8f5-m4w7s', [{ name: 'http', port: 8443, protocol: 'TCP' }]), 'api-6b7d9c8f5-x2c9d', [
      { name: 'http', port: 8443, protocol: 'TCP' },
    ]);
    const out = clientOut(apiOnHttp, { toEndpoints: [app('frontend'), { matchLabels: { app: 'api', 'k8s:io.kubernetes.pod.namespace': 'payments' } }], toPorts: [named('http')] });
    expect([
      callersOf(cartIn, 'shop/cart', ['shop/client']),
      callersOf(CILIUM, 'shop/cart', ['shop/client']),
      ['shop/frontend', 'payments/api'].map((to) => formatPorts(sidesOf(out).out('shop/client', to).ports)),
    ]).toStrictEqual([['TCP 8080'], [''], ['TCP 8080', 'TCP 8443']]);
  });

  // Cilium resolves a name once for every pod of one identity, so pods alike in their labels that give the name different
  // numbers leave netatlas unable to tell which number the rule opens.
  // Each class may get either number, so each lets both through as maybe, and says why.
  it('is sure of no port a name stands for when pods with the same labels give the name different numbers', () => {
    const twoNumbers = withPodPorts(CILIUM, 'cart-6d5f7c9b8-4xkqz', [{ name: 'http', port: 9090, protocol: 'TCP' }]);
    const rule = cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('client')], toPorts: [named('http')] }] } });
    const r = withCilium(twoNumbers, rule), e = networkEvaluator(r), client = classIn(r, 'shop/client');
    const carts = podClasses(r.pods).filter((c) => c.workloadId === 'shop/Deployment/cart');
    const fromClient = (c: PodClass) => {
      const v = e.ingress(c, client);
      return { own: c.ports.map((p) => p.port), ports: formatPorts(v.ports), maybe: formatPorts(v.maybe), cannotTell: v.cannotTell.map((x) => ({ policy: x.policy?.name, reason: x.reason })) };
    };
    const why = [{ policy: 'cart-in', reason: 'pods with the same labels give the port http different numbers' }];
    expect(carts.map(fromClient)).toStrictEqual([
      { own: [9090], ports: '', maybe: 'TCP 8080, TCP 9090', cannotTell: why },
      { own: [8080], ports: '', maybe: 'TCP 8080, TCP 9090', cannotTell: why },
    ]);
  });

  // A port name on another protocol is another port: its number on UDP does not make the TCP name unsure.
  it('is sure of the number a name stands for when the pods alike give it another number only on another protocol', () => {
    const otherProtocol = withPodPorts(CILIUM, 'cart-6d5f7c9b8-4xkqz', [
      { name: 'http', port: 8080, protocol: 'TCP' },
      { name: 'http', port: 9090, protocol: 'UDP' },
    ]);
    const rule = cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('client')], toPorts: [named('http')] }] } });
    const r = withCilium(otherProtocol, rule), e = networkEvaluator(r), client = classIn(r, 'shop/client');
    const carts = podClasses(r.pods).filter((c) => c.workloadId === 'shop/Deployment/cart');
    expect(carts.map((c) => [formatPorts(e.ingress(c, client).ports), formatPorts(e.ingress(c, client).maybe)])).toStrictEqual([
      ['TCP 8080', ''],
      ['TCP 8080', ''],
    ]);
  });

  it.each<[string, { readonly type: number; readonly family?: string }, string]>([
    ['an ICMP type', { type: 8 }, 'ICMP type 8'],
    ['an ICMPv6 type', { type: 128, family: 'IPv6' }, 'ICMPv6 type 128'],
  ])('restricts the side of a rule that allows only %s, draws no port for it, and lists it for the panel', (_case, field, text) => {
    // Cilium refuses ICMP on a restricted side unless a rule there allows it, so frontend-allow, which restricts frontend's
    // calls out, would drop the echo request; without it nothing restricts them and only cart's rule decides.
    const bothOpen = () => withoutNetworkPolicies(CILIUM, 'cart-allow', 'frontend-allow');
    const icmpOnly = withCilium(bothOpen(), validated(cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('frontend')], icmps: [{ fields: [field] }] }] } })));
    const cart = (r: ClusterResources) => {
      const v = sidesOf(r).into('shop/cart', 'shop/frontend');
      return { restricted: v.restricted, ports: formatPorts(v.ports), protocols: evaluateNetwork(r).protocols.get('shop/Deployment/cart') ?? null };
    };
    expect([cart(icmpOnly), cart(bothOpen())]).toStrictEqual([
      { restricted: true, ports: '', protocols: [{ side: 'ingress', peer: 'shop / frontend', text }] },
      { restricted: false, ports: 'every port', protocols: null },
    ]);
  });

  // Rules on requests let the call through and answer the requests they do not match, so only some requests pass, unless
  // another rule opens the same port to every request.
  it('lets only some requests through a port with HTTP rules, and every request once another rule opens the port too', () => {
    const http = { ports: [{ port: '8080', protocol: 'TCP' }], rules: { http: [{ method: 'GET', path: '/' }] } };
    const frontendIn = (...toPorts: readonly (typeof http | ReturnType<typeof port>)[]) =>
      withCilium(CILIUM, validated(cnp('shop', 'frontend-in', { specs: toPorts.map((p) => ({ endpointSelector: app('frontend'), ingress: [{ fromEndpoints: [app('client')], toPorts: [p] }] })) })));
    const call = (r: ClusterResources) => ({
      ...pairOf(r, 'shop/client', 'shop/frontend'),
      edge: evaluateNetwork(r)
        .edges.filter((e) => e.from === 'shop/Deployment/client' && e.to === 'shop/Deployment/frontend')
        .map((e) => e.someRequests ?? false),
    });
    expect([call(frontendIn(http)), call(frontendIn(http, port(8080)))]).toStrictEqual([
      { sure: 'TCP 8080', someRequests: 'TCP 8080', edge: [true] },
      { sure: 'TCP 8080', someRequests: '', edge: [false] },
    ]);
  });

  it.each<[string, object]>([
    ['Kafka rules', { rules: { kafka: [{ topic: 'orders' }] } }],
    ["a proxy's own protocol", { rules: { l7proto: 'envoy.filters.network.redis_proxy', l7: [{ command: 'get' }] } }],
    ['server names', { serverNames: ['recommender.example'] }],
    ['TLS terminated by Cilium', { terminatingTLS: { secret: { name: 'recommender-tls' } } }],
    ['TLS started by Cilium', { originatingTLS: { secret: { name: 'recommender-ca' } } }],
    ["a listener of Cilium's Envoy", { listener: { envoyConfig: { kind: 'CiliumEnvoyConfig', name: 'proxy' }, name: 'recommender' } }],
  ])('lets only some requests through a port with %s', (_case, more) => {
    const r = clientOut(CILIUM, { toEndpoints: [app('recommender')], toPorts: [{ ...port(8080), ...more }] });
    expect(pairOf(r, 'shop/client', 'shop/recommender')).toStrictEqual({ sure: 'TCP 8080', someRequests: 'TCP 8080' });
  });

  // A DNS rule that matches every name lets every query through, so every request passes.
  it('lets every request through a DNS rule that matches every name, and only some through one that matches one name', () => {
    const dns = (rule: object) =>
      clientOut(CILIUM, {
        toEndpoints: [{ matchLabels: { 'k8s:io.kubernetes.pod.namespace': 'kube-system', 'k8s-app': 'kube-dns' } }],
        toPorts: [{ ports: [{ port: '53', protocol: 'ANY' }], rules: { dns: [rule] } }],
      });
    expect([pairOf(dns({ matchPattern: '*' }), 'shop/client', 'kube-system/coredns'), pairOf(dns({ matchName: 'api.example.com' }), 'shop/client', 'kube-system/coredns')]).toStrictEqual([
      { sure: 'TCP 53, UDP 53, SCTP 53', someRequests: '' },
      { sure: 'TCP 53, UDP 53, SCTP 53', someRequests: 'TCP 53, UDP 53, SCTP 53' },
    ]);
  });

  it('cannot tell whether an allow that requires mutual authentication lets a caller in', () => {
    const recommenderIn = (more: object) =>
      withCilium(CILIUM, cnp('shop', 'recommender-in', { spec: { endpointSelector: app('recommender'), ingress: [{ fromEndpoints: [app('client')], toPorts: [port(8080)], ...more }] } }));
    const fromClient = (r: ClusterResources) => {
      const v = sidesOf(r).into('shop/recommender', 'shop/client');
      return { ports: formatPorts(v.ports), maybe: formatPorts(v.maybe), cannotTell: v.cannotTell.map((c) => ({ policy: c.policy?.name, reason: c.reason })) };
    };
    expect([fromClient(recommenderIn({ authentication: { mode: 'required' } })), fromClient(recommenderIn({}))]).toStrictEqual([
      { ports: '', maybe: 'TCP 8080', cannotTell: [{ policy: 'recommender-in', reason: 'it requires mutual authentication, which netatlas does not evaluate' }] },
      { ports: 'TCP 8080', maybe: '', cannotTell: [] },
    ]);
  });
});
