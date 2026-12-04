import { describe, expect, it } from 'vitest';
import { NO_AGENT_REASON, REASON, SETTINGS_REASON } from './cilium';
import { podClasses, type PodClass } from './classes';
import { ccnp, CILIUM, classIn, cnp, hostNetworkClassIn, withCilium, withNodeAgent, withoutCiliumAgent, withoutNetworkPolicies, withSettings } from './fixtures/cilium';
import { app, networkPolicy, SHOP, withPolicies } from './fixtures/shop';
import {
  AS_WRITTEN,
  decide,
  evaluateNetwork,
  networkEvaluator,
  type CannotTell,
  type Enforcement,
  type Entry,
  type Holds,
  type PairVerdict,
  type Peer,
  type SideVerdict,
} from './network';
import { ALL, formatPorts, type PortSet } from './ports';
import type { CiliumSettings, ClusterResources, PolicyRef } from './types';

/** The one class of a SHOP workload, which has one, as every SHOP workload does. */
const classOf = (workload: string): PodClass => {
  const c = podClasses(SHOP.pods).find((x) => x.workloadId === `shop/Deployment/${workload}`);
  if (!c) throw new Error(`no class of ${workload}`);
  return c;
};
const cart = classOf('cart');
const frontend = classOf('frontend');
const recommender = classOf('recommender');

const ref = (name: string): PolicyRef => ({ kind: 'NetworkPolicy', namespace: 'shop', name });
const tcp = (port: number): PortSet => [{ protocol: 'TCP', from: port, to: port }];

interface Rule {
  readonly name: string;
  readonly action: 'allow' | 'deny';
  /** The caller the rule names; every other caller does not match it. */
  readonly from: PodClass;
  readonly ports: PortSet;
  readonly defaultDeny?: boolean;
  /** What the rule says of cart, the workload whose incoming side every row decides. */
  readonly subject?: Holds;
  /** What the rule says of its own caller. */
  readonly peer?: Holds;
  readonly why?: string;
}

/** One rule on cart's incoming side, which asks for default deny unless the row says otherwise. */
const entry = ({ name, action, from, ports, defaultDeny = true, subject = 'yes', peer = 'yes', why }: Rule): Entry => ({
  policy: ref(name),
  side: 'ingress',
  action,
  defaultDeny,
  order: 0,
  subject: (c: PodClass) => (c.id === cart.id ? subject : 'no'),
  peer: (p: Peer) => ('class' in p && p.class.id === from.id ? peer : 'no'),
  ports: () => ports,
  someRequests: false,
  ...(why !== undefined && { why }),
  outside: [],
});

const allow = (name: string, from: PodClass, ports: PortSet, more: Partial<Rule> = {}) => entry({ name, action: 'allow', from, ports, ...more });
const deny = (name: string, from: PodClass, ports: PortSet, more: Partial<Rule> = {}) => entry({ name, action: 'deny', from, ports, ...more });

const names = (refs: readonly PolicyRef[]) => refs.map((p) => p.name);

/** A verdict as a person reads it: ports in words (`''` for none) and policies by name. */
const readable = (v: SideVerdict) => ({
  restricted: v.restricted,
  restrictedBy: names(v.restrictedBy),
  ports: formatPorts(v.ports),
  via: names(v.via),
  maybe: formatPorts(v.maybe),
  someRequests: formatPorts(v.someRequests),
  refusedBy: names(v.refusedBy),
  cannotTell: v.cannotTell.map((c: CannotTell) => (c.policy ? { policy: c.policy.name, reason: c.reason } : { reason: c.reason })),
});
type Readable = ReturnType<typeof readable>;

/** Cart's incoming side for a call from `caller`, with every entry in one set of policies that add up. */
const cartIngress = (caller: PodClass, entries: readonly Entry[], e: Enforcement = AS_WRITTEN): Readable =>
  readable(decide([{ kind: 'set', entries }], 'ingress', cart, { class: caller }, e));

/** Only the fields a row names, each in full: a row pins what its case is about and leaves the other fields to other rows. */
const only = <T extends object>(actual: T, expected: Partial<NoInfer<T>>) =>
  Object.fromEntries(Object.keys(expected).map((k) => [k, actual[k as keyof T]]));

describe('decide, one side of a call on policies whose allows add up', () => {
  it('lets in the caller an allow names, on its ports, and no other caller', () => {
    const entries = [allow('A', frontend, tcp(8080))];
    const expectedFromFrontend = { restricted: true, restrictedBy: ['A'], ports: 'TCP 8080', via: ['A'], maybe: '', refusedBy: [], cannotTell: [] };
    expect(only(cartIngress(frontend, entries), expectedFromFrontend)).toStrictEqual(expectedFromFrontend);
    const expectedFromRecommender = { ports: '', via: [] };
    expect(only(cartIngress(recommender, entries), expectedFromRecommender)).toStrictEqual(expectedFromRecommender);
  });

  it('refuses the ports a deny takes from an allow, and names the deny only when it takes one', () => {
    const onTheAllowedPort = { ports: '', refusedBy: ['D'] };
    expect(only(cartIngress(frontend, [allow('A', frontend, tcp(8080)), deny('D', frontend, tcp(8080))]), onTheAllowedPort)).toStrictEqual(
      onTheAllowedPort,
    );
    const onAnotherPort = { ports: 'TCP 8080', refusedBy: [] };
    expect(only(cartIngress(frontend, [allow('A', frontend, tcp(8080)), deny('D', frontend, tcp(9090))]), onAnotherPort)).toStrictEqual(
      onAnotherPort,
    );
  });

  // Allows of two policies add up on one side, and each caller names only the policy that lets it in.
  it('names, for each caller, the one policy that lets it in when two policies allow different callers', () => {
    const entries = [allow('A', frontend, tcp(8080)), allow('B', recommender, tcp(8080))];
    const fromFrontend = { ports: 'TCP 8080', via: ['A'] };
    expect(only(cartIngress(frontend, entries), fromFrontend)).toStrictEqual(fromFrontend);
    const fromRecommender = { ports: 'TCP 8080', via: ['B'] };
    expect(only(cartIngress(recommender, entries), fromRecommender)).toStrictEqual(fromRecommender);
  });

  // A Cilium policy can turn default deny off: its allows then restrict nothing, and its denies still refuse.
  it('leaves the side open when no policy asks for default deny, and a deny still refuses the caller it names', () => {
    const open = { restricted: false, restrictedBy: [], ports: 'every port' };
    expect(only(cartIngress(frontend, [allow('A', frontend, tcp(8080), { defaultDeny: false })]), open)).toStrictEqual(open);
    const entries = [allow('A', frontend, tcp(8080), { defaultDeny: false }), deny('D', recommender, ALL, { defaultDeny: false })];
    expect(only(cartIngress(recommender, entries), { ports: '' })).toStrictEqual({ ports: '' });
    expect(only(cartIngress(frontend, entries), { ports: 'every port' })).toStrictEqual({ ports: 'every port' });
  });

  // Nothing would pass to be refused, so the deny is not why the call is refused.
  it('refuses every caller when a deny alone asks for default deny, and names no deny as refusing', () => {
    const entries = [deny('D', frontend, tcp(8080))];
    const refused = { restricted: true, ports: '', refusedBy: [] };
    expect(only(cartIngress(frontend, entries), refused)).toStrictEqual(refused);
    expect(only(cartIngress(recommender, entries), refused)).toStrictEqual(refused);
  });

  it('cannot tell the ports of an allow whose caller it cannot tell, nor the ports a deny it cannot tell may take', () => {
    const unsureAllow = { ports: '', maybe: 'TCP 8080', cannotTell: [{ policy: 'A', reason: 'R' }] };
    expect(only(cartIngress(frontend, [allow('A', frontend, tcp(8080), { peer: 'cannot-tell', why: 'R' })]), unsureAllow)).toStrictEqual(
      unsureAllow,
    );
    const entries = [allow('A', frontend, tcp(8080)), deny('D', frontend, tcp(8080), { peer: 'cannot-tell', why: 'R' })];
    const unsureDeny = { ports: '', maybe: 'TCP 8080' };
    expect(only(cartIngress(frontend, entries), unsureDeny)).toStrictEqual(unsureDeny);
  });

  // If the policy does not select cart, nothing restricts the side and every port passes; if it does, only its allow.
  it('cannot tell any port when it cannot tell whether the policy selects the workload', () => {
    const entries = [allow('A', frontend, tcp(8080), { subject: 'cannot-tell', why: 'R' })];
    const expected = { restricted: false, ports: '', maybe: 'every port' };
    expect(only(cartIngress(frontend, entries), expected)).toStrictEqual(expected);
  });

  it('refuses everything when the settings always enforce policies, and lets every port through when enforcement is off', () => {
    const always = { restricted: true, ports: '' };
    expect(only(cartIngress(frontend, [], { mode: 'always' }), always)).toStrictEqual(always);
    const entries = [allow('A', frontend, tcp(8080)), deny('D', frontend, tcp(8080))];
    const off = { ports: 'every port', restrictedBy: [], refusedBy: [] };
    expect(only(cartIngress(frontend, entries, { mode: 'off' }), off)).toStrictEqual(off);
  });

  // Settings that cannot be read may enforce always or not at all, so only what an allow lets in is sure.
  it('is sure only of what an allow lets in when the settings cannot be read, and says why', () => {
    const unread: Enforcement = { mode: 'unknown', reason: 'S' };
    const noPolicy = { ports: '', maybe: 'every port', cannotTell: [{ reason: 'S' }] };
    expect(only(cartIngress(frontend, [], unread), noPolicy)).toStrictEqual(noPolicy);
    const withAllow = { ports: 'TCP 8080', maybe: 'TCP 1-8079, TCP 8081-65535, every UDP port, every SCTP port' };
    expect(only(cartIngress(frontend, [allow('A', frontend, tcp(8080))], unread), withAllow)).toStrictEqual(withAllow);
  });
});

/** A pair's verdict as a person reads it: ports in words (`''` for none) and policies by name. */
const readablePair = (v: PairVerdict) => ({
  sure: formatPorts(v.sure),
  maybe: formatPorts(v.maybe),
  someRequests: formatPorts(v.someRequests),
  covered: v.covered,
  via: names(v.via),
  refusedBy: names(v.refusedBy),
  reasons: [...v.reasons],
});

describe('the network on NetworkPolicies alone, in the shop cluster', () => {
  // A pair is covered when either side is restricted, even where no port passes.
  it('joins both sides of a call: sure only on the ports both let through, and covered when either side is restricted', () => {
    // Classes come from the evaluator itself, postgres's included, which lives outside the shop namespace.
    const e = networkEvaluator(SHOP);
    const classIn = (workload: string): PodClass => {
      const c = e.classes.find((x) => x.workloadId === workload);
      if (!c) throw new Error(`no class of ${workload}`);
      return c;
    };
    const pair = (from: string, to: string) => readablePair(e.pair(classIn(from), classIn(to)));
    const frontendToCart = { sure: 'TCP 8080', maybe: '', covered: true, reasons: [] };
    const frontendToRecommender = { sure: '', covered: true };
    const postgresToRecommender = { sure: 'every port', covered: false };
    expect([
      only(pair('shop/Deployment/frontend', 'shop/Deployment/cart'), frontendToCart),
      only(pair('shop/Deployment/frontend', 'shop/Deployment/recommender'), frontendToRecommender),
      only(pair('payments/Deployment/postgres', 'shop/Deployment/recommender'), postgresToRecommender),
    ]).toStrictEqual([frontendToCart, frontendToRecommender, postgresToRecommender]);
  });

  // NetworkPolicies only allow and every one of them is enforced, so nothing refuses a call and nothing is left unsure.
  it('names the policy that selects postgres, and has no policy that refuses, nothing it cannot tell and no settings that restrict every side', () => {
    const { selectedBy, refusedBy, cannotTell, allRestrictedByMode } = evaluateNetwork(SHOP);
    expect([
      selectedBy.get('payments/Deployment/postgres')?.map((p) => p.name),
      Object.fromEntries(refusedBy),
      Object.fromEntries(cannotTell),
      allRestrictedByMode,
    ]).toStrictEqual([['postgres-allow'], {}, {}, false]);
  });
});

describe('Cilium policies beside NetworkPolicies, in a cluster that runs Cilium', () => {
  const tcpPort = (port: number) => ({ ports: [{ port: String(port), protocol: 'TCP' }] });
  /** Cart's incoming side from each caller: ports in words (`''` for none) and the policies that let it in or refuse it. */
  const intoCart = (r: ClusterResources, callers: readonly string[]) => {
    const e = networkEvaluator(r);
    return callers.map((from) => {
      const v = e.ingress(classIn(r, 'shop/cart'), classIn(r, from));
      return { ports: formatPorts(v.ports), via: names(v.via), refusedBy: names(v.refusedBy) };
    });
  };

  // Cilium enforces both kinds in one datapath, so their allows on one side add up rather than each having to pass.
  it('lets a caller in when either a NetworkPolicy or a Cilium policy allows it, each caller naming the policy that does', () => {
    const cartIn = cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('client')], toPorts: [tcpPort(8080)] }] } });
    const callers = ['shop/frontend', 'shop/client'];
    expect([
      intoCart(withCilium(CILIUM, cartIn), callers),
      intoCart(CILIUM, callers),
      intoCart(withCilium(withoutNetworkPolicies(CILIUM, 'cart-allow'), cartIn), callers),
    ]).toStrictEqual([
      [
        { ports: 'TCP 8080', via: ['cart-allow'], refusedBy: [] },
        { ports: 'TCP 8080', via: ['cart-in'], refusedBy: [] },
      ],
      [
        { ports: 'TCP 8080', via: ['cart-allow'], refusedBy: [] },
        { ports: '', via: [], refusedBy: [] },
      ],
      [
        { ports: '', via: [], refusedBy: [] },
        { ports: 'TCP 8080', via: ['cart-in'], refusedBy: [] },
      ],
    ]);
  });

  it("refuses what a cluster-wide Cilium deny takes from a NetworkPolicy's allow, and names the deny only when it takes a port", () => {
    const fromLegacy = networkPolicy('shop', 'cart-from-legacy', {
      podSelector: app('cart'),
      policyTypes: ['Ingress'],
      ingress: [{ from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'legacy' } } }], ports: [{ protocol: 'TCP', port: 8080 }] }],
    });
    const refuseOn = (port: number) =>
      ccnp('refuse-legacy-to-cart', {
        spec: { endpointSelector: app('cart'), ingressDeny: [{ fromEndpoints: [{ matchLabels: { 'k8s:io.kubernetes.pod.namespace': 'legacy' } }], toPorts: [tcpPort(port)] }] },
      });
    const allowed = withPolicies(CILIUM, fromLegacy);
    expect([
      intoCart(withCilium(allowed, refuseOn(8080)), ['legacy/client']),
      intoCart(allowed, ['legacy/client']),
      intoCart(withCilium(allowed, refuseOn(9090)), ['legacy/client']),
    ]).toStrictEqual([
      [{ ports: '', via: ['cart-from-legacy'], refusedBy: ['refuse-legacy-to-cart'] }],
      [{ ports: 'TCP 8080', via: ['cart-from-legacy'], refusedBy: [] }],
      [{ ports: 'TCP 8080', via: ['cart-from-legacy'], refusedBy: [] }],
    ]);
  });

  // A call passes only on the ports both its sides let through, whichever kind of policy decides each side.
  it("passes a call on the ports both a Cilium policy on the caller's egress and a NetworkPolicy on the callee's ingress let through", () => {
    const clientOut = cnp('shop', 'client-out', {
      spec: { endpointSelector: app('client'), egress: [{ toEndpoints: [app('cart')], toPorts: [{ ports: [{ port: '8080', protocol: 'TCP' }, { port: '9090', protocol: 'TCP' }] }] }] },
    });
    const cartFromClient = (...ports: readonly number[]) =>
      networkPolicy('shop', 'cart-from-client', {
        podSelector: app('cart'),
        policyTypes: ['Ingress'],
        ingress: [{ from: [{ podSelector: app('client') }], ports: ports.map((port) => ({ protocol: 'TCP' as const, port })) }],
      });
    const sides = (r: ClusterResources) => {
      const e = networkEvaluator(r), client = classIn(r, 'shop/client'), cart = classIn(r, 'shop/cart');
      return [formatPorts(e.egress(client, cart).ports), formatPorts(e.ingress(cart, client).ports), formatPorts(e.between(client, cart))];
    };
    expect([
      sides(withPolicies(withCilium(CILIUM, clientOut), cartFromClient(8080))),
      sides(withPolicies(withCilium(CILIUM, clientOut), cartFromClient(7070, 8080))),
      sides(withCilium(CILIUM, clientOut)),
    ]).toStrictEqual([
      ['TCP 8080, TCP 9090', 'TCP 8080', 'TCP 8080'],
      ['TCP 8080, TCP 9090', 'TCP 7070, TCP 8080', 'TCP 8080'],
      ['TCP 8080, TCP 9090', '', ''],
    ]);
  });
});

describe("Cilium's settings in the verdicts", () => {
  /** A side of a call in `r`, workloads named `<namespace>/<name>`, as a person reads it. */
  const ingressOf = (r: ClusterResources, to: string, from: string) => readable(networkEvaluator(r).ingress(classIn(r, to), classIn(r, from)));
  const egressOf = (r: ClusterResources, from: string, to: string) => readable(networkEvaluator(r).egress(classIn(r, from), classIn(r, to)));

  it('restricts both sides of a workload no policy selects when Cilium always enforces, and leaves them open in its default mode', () => {
    const recommender = (r: ClusterResources) => ({
      ingress: ingressOf(r, 'shop/recommender', 'shop/frontend').restricted,
      egress: egressOf(r, 'shop/recommender', 'payments/postgres').restricted,
      callers: ['shop/frontend', 'shop/client', 'legacy/client'].map((from) => ingressOf(r, 'shop/recommender', from).ports),
      allRestrictedByMode: evaluateNetwork(r).allRestrictedByMode,
    });
    expect([recommender(withSettings(CILIUM, { mode: 'always' })), recommender(CILIUM)]).toStrictEqual([
      { ingress: true, egress: true, callers: ['', '', ''], allRestrictedByMode: true },
      { ingress: false, egress: false, callers: ['every port', 'every port', 'every port'], allRestrictedByMode: false },
    ]);
  });

  // Cilium then lets every call through, but a person must still find the policies that select a workload.
  it.each<[string, Partial<Extract<CiliumSettings, { state: 'found' }>>]>([
    ['Cilium never enforces', { mode: 'never' }],
    ["Cilium's audit mode is on", { audit: true }],
  ])('lets every call through and restricts no side when %s, and still names the policies that select each workload', (_case, change) => {
    const cart = (r: ClusterResources) => {
      const { restricted, ports, refusedBy } = ingressOf(r, 'shop/cart', 'ingress/gateway'), n = evaluateNetwork(r);
      return { restricted, ports, refusedBy, covered: [...n.covered.keys()], selectedBy: names(n.selectedBy.get('shop/Deployment/cart') ?? []) };
    };
    expect([cart(withSettings(CILIUM, change)), cart(CILIUM)]).toStrictEqual([
      { restricted: false, ports: 'every port', refusedBy: [], covered: [], selectedBy: ['cart-allow'] },
      {
        restricted: true,
        ports: '',
        refusedBy: [],
        covered: ['ingress/Deployment/gateway', 'payments/Deployment/api', 'payments/Deployment/postgres', 'shop/Deployment/cart', 'shop/Deployment/frontend'],
        selectedBy: ['cart-allow'],
      },
    ]);
  });

  it('ignores NetworkPolicies when Cilium is set not to enforce them, and still names the ones that select each workload', () => {
    const cart = (r: ClusterResources) => {
      const { restricted, ports } = ingressOf(r, 'shop/cart', 'ingress/gateway');
      return { restricted, ports, selectedBy: names(evaluateNetwork(r).selectedBy.get('shop/Deployment/cart') ?? []) };
    };
    expect([cart(withSettings(CILIUM, { k8sNetworkPolicy: false })), cart(CILIUM)]).toStrictEqual([
      { restricted: false, ports: 'every port', selectedBy: ['cart-allow'] },
      { restricted: true, ports: '', selectedBy: ['cart-allow'] },
    ]);
  });

  // With the opt-out off, Cilium reads every rule as asking for default deny, whatever the rule says.
  it("restricts the side of a rule that turns default deny off when Cilium's setting for that is off", () => {
    const denyOnly = cnp('shop', 'recommender-deny-only', {
      spec: { endpointSelector: app('recommender'), enableDefaultDeny: { ingress: false }, ingressDeny: [{ fromEndpoints: [app('frontend')] }] },
    });
    const callers = (r: ClusterResources) => ['shop/frontend', 'shop/client'].map((from) => ingressOf(r, 'shop/recommender', from).ports);
    expect([callers(withSettings(withCilium(CILIUM, denyOnly), { nonDefaultDeny: false })), callers(withCilium(CILIUM, denyOnly))]).toStrictEqual([
      ['', ''],
      ['', 'every port'],
    ]);
  });

  // Cilium's agent may run under another name, as in a managed dataplane, so
  // where a Cilium kind holds a policy and no Cilium agent is found, the deny may refuse frontend or do nothing. Without
  // Cilium's settings ConfigMap netatlas does not know which labels Cilium's selectors see either.
  it("cannot tell whether a Cilium deny refuses a call where the cluster holds it and netatlas finds no Cilium agent, and judges NetworkPolicies as before where Cilium's kinds are not served", () => {
    const deny = cnp('shop', 'cart-deny-frontend', { spec: { endpointSelector: app('cart'), ingressDeny: [{ fromEndpoints: [app('frontend')] }] } });
    const frontendIntoCart = (r: ClusterResources) => {
      const { ports, maybe, via, refusedBy, cannotTell } = ingressOf(r, 'shop/cart', 'shop/frontend');
      return { ports, maybe, via, refusedBy, cannotTell };
    };
    expect([frontendIntoCart(withoutCiliumAgent(withCilium(CILIUM, deny))), frontendIntoCart(withCilium(CILIUM, deny)), frontendIntoCart(SHOP)]).toStrictEqual([
      {
        ports: '',
        maybe: 'every port',
        via: [],
        refusedBy: ['cart-deny-frontend'],
        cannotTell: [{ reason: NO_AGENT_REASON }, { policy: 'cart-allow', reason: SETTINGS_REASON }, { policy: 'cart-deny-frontend', reason: SETTINGS_REASON }],
      },
      { ports: '', maybe: '', via: ['cart-allow'], refusedBy: ['cart-deny-frontend'], cannotTell: [] },
      { ports: 'TCP 8080', maybe: '', via: ['cart-allow'], refusedBy: [], cannotTell: [] },
    ]);
  });

  // Unread settings may enforce never, which lets every call in, or always, which refuses a side no policy restricts.
  // An allow on namespaces alone stays sure: no mode and no label filter can take it away.
  it.each<[string, Exclude<CiliumSettings, { state: 'found' }>['state']]>([
    ["netatlas's role may not read them", 'forbidden'],
    ['their ConfigMap is missing', 'missing'],
    ['they hold a value Cilium would not take', 'unparsable'],
    ["the agent's own flags set them", 'overridden'],
  ])("is sure only of what a NetworkPolicy allows by namespace when Cilium's settings cannot be read because %s", (_case, state) => {
    const legacyFromShop = networkPolicy('legacy', 'legacy-from-shop', {
      podSelector: {},
      policyTypes: ['Ingress'],
      ingress: [{ from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'shop' } } }] }],
    });
    const sides = (r: ClusterResources) => {
      const fromFrontend = ingressOf(r, 'legacy/cart', 'shop/frontend'), fromClient = ingressOf(r, 'legacy/cart', 'legacy/client');
      const out = egressOf(r, 'legacy/client', 'shop/recommender');
      return [
        { ports: fromFrontend.ports, maybe: fromFrontend.maybe },
        { ports: fromClient.ports, maybe: fromClient.maybe, cannotTell: fromClient.cannotTell },
        { ports: out.ports, maybe: out.maybe },
      ];
    };
    const unread = withSettings(withPolicies(CILIUM, legacyFromShop), { state });
    expect([sides(unread), sides(withPolicies(CILIUM, legacyFromShop))]).toStrictEqual([
      [
        { ports: 'every port', maybe: '' },
        { ports: '', maybe: 'every port', cannotTell: [{ reason: "netatlas cannot read Cilium's settings" }] },
        { ports: '', maybe: 'every port' },
      ],
      [
        { ports: 'every port', maybe: '' },
        { ports: '', maybe: '', cannotTell: [] },
        { ports: 'every port', maybe: '' },
      ],
    ]);
  });
});

// Cilium lets the node into each pod on it whatever its rules say, unless allow-localhost is policy (pkg/policy/repository.go:492-494
// at v1.20.5), and a pod on the node's network calls as its node: netatlas does not know whether node-agent runs on
// cart's node, so it cannot tell whether the call passes. The map draws no line for it; the pair says why.
describe("a caller on the node's network into a pod a policy restricts", () => {
  it("cannot tell whether node-agent reaches cart while Cilium lets the node into its pods, and is sure it does not where allow-localhost is policy", () => {
    const intoCart = (r: ClusterResources) => {
      const { sure, maybe, reasons } = readablePair(networkEvaluator(r).pair(hostNetworkClassIn(r, 'shop/node-agent', true), classIn(r, 'shop/cart')));
      return { sure, maybe, reasons };
    };
    expect([intoCart(withNodeAgent(CILIUM)), intoCart(withSettings(withNodeAgent(CILIUM), { allowLocalhost: 'policy' }))]).toStrictEqual([
      { sure: '', maybe: 'every port', reasons: [REASON.hostNetwork('shop / node-agent')] },
      { sure: '', maybe: '', reasons: [] },
    ]);
  });
});

describe("what Cilium's selectors see, where its settings cannot be read", () => {
  // Unread settings may hold a label filter that leaves app out, so a NetworkPolicy that selects by it may not hold.
  it("cannot tell whether cart-allow lets frontend into cart when Cilium's settings cannot be read, and is sure of it when they are found", () => {
    const frontendIntoCart = (r: ClusterResources) => {
      const v = readable(networkEvaluator(r).ingress(classIn(r, 'shop/cart'), classIn(r, 'shop/frontend')));
      return { ports: v.ports, maybe: v.maybe, cannotTell: v.cannotTell };
    };
    expect([frontendIntoCart(withSettings(CILIUM, { state: 'forbidden' })), frontendIntoCart(CILIUM)]).toStrictEqual([
      {
        ports: '',
        maybe: 'every port',
        cannotTell: [{ reason: "netatlas cannot read Cilium's settings" }, { policy: 'cart-allow', reason: "netatlas cannot read Cilium's settings" }],
      },
      { ports: 'TCP 8080', maybe: '', cannotTell: [] },
    ]);
  });
});
