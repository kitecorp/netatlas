import { describe, expect, it } from 'vitest';
import {
  AMBIENT_SHOP,
  authorizationPolicy,
  deniedInto,
  disagreeInto,
  endpointSlice,
  FRONTEND_ONLY,
  gateway as gatewayObject,
  ISTIO_WAYPOINT_CLASS,
  LEGACY_VM_FRONTEND,
  legacyOf,
  legacyVm,
  legacyVmOnPaymentsWaypoint,
  MESH_DENY_ADMIN,
  POSTGRES_THROUGH_SHOP,
  RECOMMENDER_AT_SERVICE,
  RECOMMENDER_DENY_ALL,
  RECOMMENDER_DENY_FRONTEND,
  RECOMMENDER_FRONTEND,
  recommenderAs,
  recommenderWithoutWaypoint,
  REQUIRE_WAYPOINT,
  service,
  serviceEntry,
  SHOP,
  WAYPOINT_API,
  WAYPOINT_DENY_FRONTEND,
  WAYPOINT_FOR_ALL,
  WAYPOINT_FRONTEND,
  WAYPOINT_SHOP,
  WAYPOINT_UNSEEN,
  waypointPodsOf,
  withEndpointSlices,
  withGateways,
  withPodIps,
  withPolicies,
  withServiceEntries,
  withServices,
} from './fixtures/shop';
import { evaluateAuthorizationPolicies, istioMatch, type IstioEdge } from './istio';
import { workloadWays } from './waypoints';
import type { AuthorizationPolicyObject, AuthorizationPolicySpec, ClusterResources, Labels, Mesh, PolicyRef, ServiceEntryObject, ServiceEntrySpec, ServiceInfo } from './types';

const gateway = 'ingress/Deployment/gateway';
const frontend = 'shop/Deployment/frontend';
const cart = 'shop/Deployment/cart';
const recommender = 'shop/Deployment/recommender';
const api = 'payments/Deployment/api';
const postgres = 'payments/Deployment/postgres';
const coredns = 'kube-system/Deployment/coredns';
const waypointId = 'shop/Deployment/waypoint';

const ref = (namespace: string, name: string): PolicyRef => ({ kind: 'AuthorizationPolicy', namespace, name });
const onCart = { matchLabels: { app: 'cart' } };
const DEPENDS = 'depends on the request';
const PLAIN = 'accepted unless mutual TLS is STRICT';

const policy = (name: string): AuthorizationPolicyObject => {
  const p = SHOP.authorizationPolicies === 'not-installed' ? undefined : SHOP.authorizationPolicies.find((x) => x.metadata.name === name);
  if (!p) throw new Error(`SHOP has no AuthorizationPolicy ${name}`);
  return p;
};

/** SHOP's policy `name` with its spec changed by `change`. */
const changed = (name: string, change: (spec: AuthorizationPolicySpec) => AuthorizationPolicySpec): AuthorizationPolicyObject => {
  const p = policy(name);
  return { ...p, spec: change(p.spec) };
};

const withCartMesh = (mesh: Mesh): ClusterResources => ({ ...SHOP, pods: SHOP.pods.map((p) => (p.workload.name === 'cart' ? { ...p, mesh } : p)) });

/**
 * The policies an edge names: the ALLOW policies that let the call in, then, after `unless`, the CUSTOM and DENY
 * policies that may refuse some of its requests. Neither of those two allows anything, so neither is ever among
 * the first (istio/api security/v1beta1/authorization_policy.proto:28-33 at 97748e4).
 */
const policiesOf = (e: IstioEdge) =>
  [e.via.map((v) => v.name).join(','), ...(e.mayRefuse?.length ? [`unless ${e.mayRefuse.map((v) => v.name).join(',')}`] : [])].filter(Boolean).join(' ');

const rows = (r: ClusterResources) => evaluateAuthorizationPolicies(r).edges.map((e) => [e.from, e.to, e.label, policiesOf(e), e.depends ?? '', e.plainText ?? '']);

const SHOP_EDGES = [
  [cart, api, 'POST /pay', 'api-callers', '', ''],
  [frontend, cart, 'GET /cart', 'cart-callers', '', ''],
];

it('lets only the named principals call, labelled by operation', () => {
  expect(rows(SHOP)).toEqual(SHOP_EDGES);
});

describe('labels', () => {
  it.each<[string, AuthorizationPolicySpec['rules'], string[][]]>([
    [
      'each operation, with its port, joined by semicolons',
      [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend'] } }], to: [{ operation: { methods: ['GET', 'POST'], paths: ['/cart', '/cart/*'], ports: ['8080'] } }, { operation: { methods: ['DELETE'] } }] }],
      [[frontend, cart, 'GET,POST /cart,/cart/* port 8080; DELETE', 'cart-callers', '', '']],
    ],
    ['a rule with no operations allows any request', [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend'] } }] }], [[frontend, cart, 'any request', 'cart-callers', '', '']]],
  ])('label %#: %s', (_name, rules, expected) => {
    expect(rows(withPolicies(SHOP, changed('cart-callers', (spec) => ({ ...spec, rules })))).filter(([, to]) => to === cart)).toEqual(expected);
  });
});

describe('not- fields exclude what they name', () => {
  it.each<[string, AuthorizationPolicyObject, string[][]]>([
    [
      'a DENY of everyone but frontend leaves frontend in',
      authorizationPolicy('shop', 'cart-deny-others', { selector: onCart, action: 'DENY', rules: [{ from: [{ source: { notPrincipals: ['cluster.local/ns/shop/sa/frontend'] } }] }] }),
      [[frontend, cart, 'GET /cart', 'cart-callers', '', '']],
    ],
    [
      'an ALLOW of every namespace but payments lets the rest in, plain text too, which has no namespace',
      authorizationPolicy('shop', 'cart-callers', { selector: onCart, action: 'ALLOW', rules: [{ from: [{ source: { notNamespaces: ['payments'] } }] }] }),
      [
        [gateway, cart, 'any request', 'cart-callers', '', PLAIN],
        [coredns, cart, 'any request', 'cart-callers', '', PLAIN],
        [frontend, cart, 'any request', 'cart-callers', '', ''],
        [recommender, cart, 'any request', 'cart-callers', '', ''],
      ],
    ],
  ])('not %#: %s', (_name, p, expected) => {
    expect(rows(withPolicies(SHOP, p)).filter(([, to]) => to === cart)).toEqual(expected);
  });
});

describe('policies that leave no edge into cart', () => {
  it.each<[string, AuthorizationPolicyObject]>([
    ['an ALLOW policy with no rules denies everything', authorizationPolicy('shop', 'cart-callers', { selector: onCart, action: 'ALLOW' })],
    [
      'a DENY from shop wins over the ALLOW for frontend',
      authorizationPolicy('shop', 'cart-deny-shop', { selector: onCart, action: 'DENY', rules: [{ from: [{ source: { namespaces: ['shop'] } }] }] }),
    ],
  ])('no edge %#: %s', (_name, p) => {
    expect(rows(withPolicies(SHOP, p)).filter(([, to]) => to === cart)).toEqual([]);
  });
});

describe('the workloads a policy applies to', () => {
  const quarantine = { action: 'DENY' as const, rules: [{ from: [{ source: { namespaces: ['quarantine'] } }] }] };
  it.each<[string, AuthorizationPolicyObject, string[]]>([
    ['a policy in the root namespace applies to all 7 workloads', authorizationPolicy('istio-system', 'mesh-wide', quarantine), [gateway, coredns, api, postgres, cart, frontend, recommender]],
    ['a policy with no selector in shop applies to shop only', authorizationPolicy('shop', 'mesh-wide', quarantine), [cart, frontend, recommender]],
  ])('applied %#: %s', (_name, p, expected) => {
    const { applied } = evaluateAuthorizationPolicies(withPolicies(SHOP, p));
    expect([...applied].filter(([, refs]) => refs.some((x) => x.name === 'mesh-wide')).map(([w]) => w)).toEqual(expected);
  });
});

// Istio does not enforce a policy annotated istio.io/dry-run "true": it only logs what the policy would have done
// (https://istio.io/latest/docs/tasks/security/authorization/authz-dry-run/, for ALLOW and DENY policies). So such a
// policy closes no workload, refuses no pair and allows none.
describe('a policy in dry-run mode', () => {
  const dryRun = (p: AuthorizationPolicyObject): AuthorizationPolicyObject => ({ ...p, metadata: { ...p.metadata, annotations: { 'istio.io/dry-run': 'true' } } });
  const denyShop = authorizationPolicy('shop', 'cart-deny-shop', { selector: onCart, action: 'DENY', rules: [{ from: [{ source: { namespaces: ['shop'] } }] }] });

  it.each<[string, ClusterResources, unknown]>([
    // Enforced, this DENY policy leaves frontend no edge into cart ('policies that leave no edge into cart').
    ['a DENY policy refuses no call: frontend still calls cart', withPolicies(SHOP, dryRun(denyShop)), SHOP_EDGES],
    // cart-callers is cart's only ALLOW policy: in dry-run it names no caller, and no edge into cart says who may call.
    ['an ALLOW policy allows no call by name: no edge into cart', withPolicies(SHOP, dryRun(policy('cart-callers'))), [[cart, api, 'POST /pay', 'api-callers', '', '']]],
  ])('edges %#: %s', (_name, r, expected) => expect(rows(r)).toEqual(expected));

  // Istio reads the annotation with Go's strconv.ParseBool: for sidecars and waypoints in isDryRun
  // (pilot/pkg/security/authz/builder/builder.go), for ztunnel in convertAuthorizationPolicy
  // (pilot/pkg/serviceregistry/ambient/authorization.go), both at 1.32.0. ParseBool reads 1, t, T, TRUE, true and True
  // as true, and 0, f, F, FALSE, false and False as false; any other value it cannot read, and Istio then enforces the
  // policy, as it does for false. An empty value is enforced too: ztunnel's reader skips it, and ParseBool cannot read it.
  const annotated = (p: AuthorizationPolicyObject, value: string): AuthorizationPolicyObject => ({ ...p, metadata: { ...p.metadata, annotations: { 'istio.io/dry-run': value } } });
  const DRY_RUN_VALUES = ['1', 't', 'T', 'TRUE', 'True', 'true'];
  const ENFORCED_VALUES = ['false', '0', 'yes', ''];

  // Enforced, the empty rule refuses every caller of recommender, outside the mesh too, and closes it.
  it.each<[string, { closed: string[]; denied: string[] }]>([
    ...DRY_RUN_VALUES.map((value): [string, { closed: string[]; denied: string[] }] => [value, { closed: [], denied: [] }]),
    ...ENFORCED_VALUES.map((value): [string, { closed: string[]; denied: string[] }] => [value, { closed: [recommender], denied: [gateway, coredns, api, postgres, cart, frontend] }]),
  ])('a DENY policy by selector with an empty rule, annotated istio.io/dry-run "%s", closes and refuses these', (value, expected) => {
    const result = evaluateAuthorizationPolicies(withPolicies(SHOP, annotated(RECOMMENDER_DENY_ALL, value)));

    expect({ closed: [...result.denyEvery.keys()], denied: result.denied.filter((d) => d.to === recommender).map((d) => d.from) }).toStrictEqual(expected);
  });

  // A policy attached to the waypoint is applied by the waypoint, which reads the annotation as a sidecar does. Enforced,
  // the empty rule refuses every call through the waypoint, which the callers in ambient mode alone take: those outside
  // the mesh and the waypoint itself, which runs a proxy of its own, call recommender's pods straight.
  const waypointDenyAll = authorizationPolicy('shop', 'waypoint-deny-all', { targetRefs: [{ group: 'gateway.networking.k8s.io', kind: 'Gateway', name: 'waypoint' }], action: 'DENY', rules: [{}] });
  it.each<[string, string[]]>([
    ...DRY_RUN_VALUES.map((value): [string, string[]] => [value, []]),
    ...ENFORCED_VALUES.map((value): [string, string[]] => [value, [api, postgres, cart, frontend]]),
  ])('a DENY policy at the waypoint with an empty rule, annotated istio.io/dry-run "%s", refuses these callers of recommender', (value, expected) => {
    const result = evaluateAuthorizationPolicies(withPolicies(WAYPOINT_FOR_ALL, annotated(waypointDenyAll, value)));

    expect(result.denied.filter((d) => d.to === recommender).map((d) => d.from)).toStrictEqual(expected);
  });
});

it('marks a workload outside the mesh: Istio does not enforce its policies', () => {
  expect([...evaluateAuthorizationPolicies(withCartMesh('none')).notEnforced]).toEqual([[cart, [ref('shop', 'cart-callers')]]]);
});

describe('istioMatch', () => {
  it.each<[string, boolean]>([
    ['cluster.local/ns/shop/sa/frontend', true],
    ['*', true],
    ['cluster.local/ns/shop/*', true],
    ['*/sa/frontend', true],
    ['cluster.local/ns/pay/*', false],
    ['cluster.local/ns/shop/sa/front', false],
    ['*/sa/cart', false],
  ])('istioMatch %#: %s', (pattern, expected) => {
    expect(istioMatch(pattern, 'cluster.local/ns/shop/sa/frontend')).toBe(expected);
  });

  // A plain-text request has no peer identity, so its principal and namespace are empty.
  it.each<[string, boolean]>([
    ['*', false],
    ['cluster.local/*', false],
    ['*/sa/frontend', false],
  ])('istioMatch on an empty value %#: %s', (pattern, expected) => {
    expect(istioMatch(pattern, '')).toBe(expected);
  });
});

describe('a call that depends on the request', () => {
  // The policies that may decide against a request are named apart from the ALLOW policy that lets it in: they allow nothing.
  it.each<[string, ClusterResources, string]>([
    [
      'a when condition on the ALLOW rule',
      withPolicies(
        SHOP,
        changed('cart-callers', (spec) => ({ ...spec, rules: (spec.rules ?? []).map((rule) => ({ ...rule, when: [{ key: 'request.headers[x-tenant]', values: ['eu'] }] })) })),
      ),
      'cart-callers',
    ],
    [
      'a CUSTOM policy, which an external service decides',
      withPolicies(SHOP, authorizationPolicy('shop', 'cart-ext-authz', { selector: onCart, action: 'CUSTOM', provider: { name: 'ext-authz' }, rules: [{ to: [{ operation: { paths: ['/cart'] } }] }] })),
      'cart-callers unless cart-ext-authz',
    ],
    [
      'a DENY that needs the request',
      withPolicies(SHOP, authorizationPolicy('shop', 'cart-deny-header', { selector: onCart, action: 'DENY', rules: [{ when: [{ key: 'request.headers[x-blocked]', values: ['1'] }] }] })),
      'cart-callers unless cart-deny-header',
    ],
    // Istio denies only the requests a DENY rule's operation matches, so the caller's other requests still get in.
    [
      'a DENY of one method',
      withPolicies(SHOP, authorizationPolicy('shop', 'cart-deny-delete', { selector: onCart, action: 'DENY', rules: [{ to: [{ operation: { methods: ['DELETE'] } }] }] })),
      'cart-callers unless cart-deny-delete',
    ],
    [
      'a DENY of the admin paths',
      withPolicies(SHOP, authorizationPolicy('shop', 'cart-deny-admin', { selector: onCart, action: 'DENY', rules: [{ to: [{ operation: { paths: ['/admin*'] } }] }] })),
      'cart-callers unless cart-deny-admin',
    ],
    [
      'a DENY of one port, which netatlas shows but does not check',
      withPolicies(SHOP, authorizationPolicy('shop', 'cart-deny-port', { selector: onCart, action: 'DENY', rules: [{ to: [{ operation: { ports: ['9090'] } }] }] })),
      'cart-callers unless cart-deny-port',
    ],
    // A common hardening: one DENY policy for the whole mesh. It must not be named beside every ALLOW policy as if it allowed the call too.
    ['a DENY in the root namespace, for every workload in the mesh, that keeps frontend from the admin paths', withPolicies(SHOP, MESH_DENY_ADMIN), 'cart-callers unless mesh-deny-admin'],
  ])('depends %#: %s', (_name, r, policies) => {
    expect(rows(r).filter(([from, to]) => from === frontend && to === cart)).toEqual([[frontend, cart, 'GET /cart', policies, DEPENDS, '']]);
  });

  describe('with no ALLOW policy, the CUSTOM and DENY policies that may match a caller make its call depend on the request', () => {
    const onPostgres = { matchLabels: { app: 'postgres' } };
    const customFor = (rules: AuthorizationPolicySpec['rules']) =>
      authorizationPolicy('payments', 'postgres-ext-authz', { selector: onPostgres, action: 'CUSTOM', provider: { name: 'ext-authz' }, rules });
    const quarantine = authorizationPolicy('payments', 'postgres-deny-quarantine', { selector: onPostgres, action: 'DENY', rules: [{ from: [{ source: { namespaces: ['quarantine'] } }] }] });
    const header = authorizationPolicy('payments', 'postgres-deny-header', {
      selector: onPostgres,
      action: 'DENY',
      rules: [{ from: [{ source: { namespaces: ['payments', 'shop'] } }], when: [{ key: 'request.headers[x-blocked]', values: ['1'] }] }],
    });
    it.each<[string, AuthorizationPolicyObject[], string[][]]>([
      [
        'a CUSTOM policy for every request reaches every caller, plain text too',
        [customFor([{}])],
        [
          [gateway, postgres, 'any request', 'unless postgres-ext-authz', DEPENDS, PLAIN],
          [coredns, postgres, 'any request', 'unless postgres-ext-authz', DEPENDS, PLAIN],
          [api, postgres, 'any request', 'unless postgres-ext-authz', DEPENDS, ''],
          [cart, postgres, 'any request', 'unless postgres-ext-authz', DEPENDS, ''],
          [frontend, postgres, 'any request', 'unless postgres-ext-authz', DEPENDS, ''],
          [recommender, postgres, 'any request', 'unless postgres-ext-authz', DEPENDS, ''],
        ],
      ],
      [
        'a CUSTOM policy for one caller and a DENY for another namespace name only the one that matches',
        [customFor([{ from: [{ source: { principals: ['cluster.local/ns/payments/sa/api'] } }] }]), quarantine],
        [[api, postgres, 'any request', 'unless postgres-ext-authz', DEPENDS, '']],
      ],
      [
        'a DENY that needs the request names itself, beside the CUSTOM policy where both match',
        [customFor([{ from: [{ source: { principals: ['cluster.local/ns/payments/sa/api'] } }] }]), header],
        [
          [api, postgres, 'any request', 'unless postgres-deny-header,postgres-ext-authz', DEPENDS, ''],
          [cart, postgres, 'any request', 'unless postgres-deny-header', DEPENDS, ''],
          [frontend, postgres, 'any request', 'unless postgres-deny-header', DEPENDS, ''],
          [recommender, postgres, 'any request', 'unless postgres-deny-header', DEPENDS, ''],
        ],
      ],
    ])('may refuse %#: %s', (_name, ps, expected) => {
      expect(rows(withPolicies(SHOP, ...ps)).filter(([, to]) => to === postgres)).toEqual(expected);
    });
  });
});

describe('a caller outside the mesh has no identity, so only rules that ask for none let it in', () => {
  it.each<[string, AuthorizationPolicyObject, string[][]]>([
    [
      'an ALLOW rule with no from',
      authorizationPolicy('shop', 'cart-callers', { selector: onCart, action: 'ALLOW', rules: [{ to: [{ operation: { methods: ['GET'] } }] }] }),
      [[gateway, cart, 'GET', 'cart-callers', '', PLAIN]],
    ],
    ['the shop policy, which names principals only', policy('cart-callers'), []],
    [
      'any principal, which needs a principal to be there',
      authorizationPolicy('shop', 'cart-callers', { selector: onCart, action: 'ALLOW', rules: [{ from: [{ source: { principals: ['*'] } }] }] }),
      [],
    ],
    [
      'every principal but one, which a request without one is not',
      authorizationPolicy('shop', 'cart-callers', { selector: onCart, action: 'ALLOW', rules: [{ from: [{ source: { notPrincipals: ['cluster.local/ns/shop/sa/recommender'] } }] }] }),
      [[gateway, cart, 'any request', 'cart-callers', '', PLAIN]],
    ],
  ])('outside the mesh %#: %s', (_name, p, expected) => {
    expect(rows(withPolicies(SHOP, p)).filter(([from, to]) => from === gateway && to === cart)).toEqual(expected);
  });
});

describe('the other identity fields of a source', () => {
  const allowCart = (rule: NonNullable<AuthorizationPolicySpec['rules']>[number]) =>
    authorizationPolicy('shop', 'cart-callers', { selector: onCart, action: 'ALLOW', rules: [rule] });
  it.each<[string, AuthorizationPolicyObject, string[][]]>([
    ['serviceAccounts naming frontend admits frontend only', allowCart({ from: [{ source: { serviceAccounts: ['shop/frontend'] } }] }), [[frontend, cart, 'any request', 'cart-callers', '', '']]],
    [
      'serviceAccounts without a namespace means the policy namespace',
      allowCart({ from: [{ source: { serviceAccounts: ['frontend'] } }] }),
      [[frontend, cart, 'any request', 'cart-callers', '', '']],
    ],
    [
      'notServiceAccounts naming frontend admits the others, plain text too',
      allowCart({ from: [{ source: { notServiceAccounts: ['shop/frontend'] } }] }),
      [
        [gateway, cart, 'any request', 'cart-callers', '', PLAIN],
        [recommender, cart, 'any request', 'cart-callers', '', ''],
      ],
    ],
    [
      'trustDomains matching the cluster admits the callers in the mesh only',
      allowCart({ from: [{ source: { trustDomains: ['cluster.*'] } }] }),
      [
        [frontend, cart, 'any request', 'cart-callers', '', ''],
        [recommender, cart, 'any request', 'cart-callers', '', ''],
      ],
    ],
    ['notTrustDomains naming the cluster admits plain text only', allowCart({ from: [{ source: { notTrustDomains: ['cluster.local'] } }] }), [[gateway, cart, 'any request', 'cart-callers', '', PLAIN]]],
  ])('identity %#: %s', (_name, p, expected) => {
    expect(rows(withPolicies(SHOP, p)).filter(([from, to]) => [gateway, frontend, recommender].includes(from ?? '') && to === cart)).toEqual(expected);
  });
});

describe('a field netatlas does not know makes the rule depend on the request, never allow any source', () => {
  const frontendOnly = { source: { principals: ['cluster.local/ns/shop/sa/frontend'] } };
  it.each<[string, NonNullable<AuthorizationPolicySpec['rules']>[number], string[][]]>([
    [
      'in a source',
      { from: [{ source: { sourceLabels: ['team=shop'] } }] },
      [
        [gateway, cart, 'any request', 'cart-callers', DEPENDS, PLAIN],
        [frontend, cart, 'any request', 'cart-callers', DEPENDS, ''],
        [recommender, cart, 'any request', 'cart-callers', DEPENDS, ''],
      ],
    ],
    [
      'beside source in a from entry',
      { from: [{ origin: { principals: ['cluster.local/ns/shop/sa/frontend'] } }] },
      [
        [gateway, cart, 'any request', 'cart-callers', DEPENDS, PLAIN],
        [frontend, cart, 'any request', 'cart-callers', DEPENDS, ''],
        [recommender, cart, 'any request', 'cart-callers', DEPENDS, ''],
      ],
    ],
    ['in an operation', { from: [frontendOnly], to: [{ operation: { methods: ['GET'], headerNames: ['x-user'] } }] }, [[frontend, cart, 'GET', 'cart-callers', DEPENDS, '']]],
    ['in the rule itself', { from: [frontendOnly], audiences: ['shop'] }, [[frontend, cart, 'any request', 'cart-callers', DEPENDS, '']]],
  ])('unknown %#: %s', (_name, rule, expected) => {
    const p = authorizationPolicy('shop', 'cart-callers', { selector: onCart, action: 'ALLOW', rules: [rule] });
    expect(rows(withPolicies(SHOP, p)).filter(([from, to]) => [gateway, frontend, recommender].includes(from ?? '') && to === cart)).toEqual(expected);
  });
});

it('does not evaluate a policy attached by targetRefs', () => {
  const waypoint = authorizationPolicy('shop', 'cart-waypoint', {
    targetRefs: [{ group: 'gateway.networking.k8s.io', kind: 'Gateway', name: 'waypoint' }],
    action: 'ALLOW',
    rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/recommender'] } }] }],
  });
  expect(evaluateAuthorizationPolicies(withPolicies(SHOP, waypoint)).notEvaluated).toEqual([ref('shop', 'cart-waypoint')]);
});

it('ignores an AUDIT policy, which only logs', () => {
  const audit = authorizationPolicy('shop', 'cart-audit', { selector: onCart, action: 'AUDIT', rules: [{}] });
  const r = withPolicies(SHOP, audit);
  expect([rows(r), evaluateAuthorizationPolicies(r).applied.get(cart)]).toEqual([SHOP_EDGES, [ref('shop', 'cart-callers')]]);
});

it('matches principals in the cluster trust domain only: example.org gives no edges', () => {
  expect(rows({ ...SHOP, istioSettings: { ...SHOP.istioSettings, trustDomain: 'example.org' } })).toEqual([]);
});

// ztunnel, the only proxy of an ambient destination without a waypoint, cannot read HTTP: an ALLOW rule
// with an HTTP attribute never matches, and a DENY rule enforces only its other attributes
// (https://istio.io/latest/docs/ambient/usage/l4-policy/, "Policies with Layer 7 conditions").
describe('an ambient destination applies only the attributes ztunnel can read', () => {
  const frontendOnly = { source: { principals: ['cluster.local/ns/shop/sa/frontend'] } };
  const allowFrontend = authorizationPolicy('shop', 'cart-callers', { selector: onCart, action: 'ALLOW', rules: [{ from: [frontendOnly] }] });
  const ambient = (...ps: AuthorizationPolicyObject[]) => rows(withPolicies(withCartMesh('ambient'), ...ps)).filter(([from, to]) => from === frontend && to === cart);
  const deny = (name: string, rules: AuthorizationPolicySpec['rules']) => authorizationPolicy('shop', name, { selector: onCart, action: 'DENY', rules });
  it.each<[string, AuthorizationPolicyObject[], string[][]]>([
    ['an ALLOW rule with a method and path never matches, so nothing gets in', [policy('cart-callers')], []],
    // Istio never sends a CUSTOM policy to ztunnel ("ztunnel does not support the CUSTOM action").
    [
      'a CUSTOM policy decides nothing',
      [allowFrontend, authorizationPolicy('shop', 'cart-ext-authz', { selector: onCart, action: 'CUSTOM', provider: { name: 'ext-authz' }, rules: [{}] })],
      [[frontend, cart, 'any request', 'cart-callers', '', '']],
    ],
    // ztunnel's source match has no trust domain, so the field is dropped, and a source left empty matches nothing.
    ['an ALLOW source with only trustDomains matches nothing', [authorizationPolicy('shop', 'cart-callers', { selector: onCart, action: 'ALLOW', rules: [{ from: [{ source: { trustDomains: ['cluster.local'] } }] }] })], []],
    [
      'an ALLOW source with a principal and another trust domain still matches the principal',
      [authorizationPolicy('shop', 'cart-callers', { selector: onCart, action: 'ALLOW', rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend'], trustDomains: ['example.org'] } }] }] })],
      [[frontend, cart, 'any request', 'cart-callers', '', '']],
    ],
    ['a DENY source with only notTrustDomains matches nothing', [allowFrontend, deny('cart-deny-foreign', [{ from: [{ source: { notTrustDomains: ['example.org'] } }] }])], [[frontend, cart, 'any request', 'cart-callers', '', '']]],
    [
      'an ALLOW rule with a JWT principal never matches',
      [authorizationPolicy('shop', 'cart-callers', { selector: onCart, action: 'ALLOW', rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend'], requestPrincipals: ['*'] } }] }] })],
      [],
    ],
    [
      'an ALLOW rule with an HTTP condition never matches',
      [authorizationPolicy('shop', 'cart-callers', { selector: onCart, action: 'ALLOW', rules: [{ from: [frontendOnly], when: [{ key: 'request.headers[x-team]', values: ['shop'] }] }] })],
      [],
    ],
    [
      'an ALLOW rule with a port only still matches',
      [authorizationPolicy('shop', 'cart-callers', { selector: onCart, action: 'ALLOW', rules: [{ from: [frontendOnly], to: [{ operation: { ports: ['8080'] } }] }] })],
      [[frontend, cart, 'port 8080', 'cart-callers', '', '']],
    ],
    ['a DENY rule with only a method is skipped and blocks nothing', [allowFrontend, deny('cart-deny-delete', [{ to: [{ operation: { methods: ['DELETE'] } }] }])], [[frontend, cart, 'any request', 'cart-callers', '', '']]],
    [
      'a DENY rule with the caller in one entry and a method in another never matches',
      [allowFrontend, deny('cart-deny-delete', [{ from: [frontendOnly], to: [{ operation: { methods: ['DELETE'] } }] }])],
      [[frontend, cart, 'any request', 'cart-callers', '', '']],
    ],
    ['a DENY rule with an HTTP condition never matches', [allowFrontend, deny('cart-deny-header', [{ from: [frontendOnly], when: [{ key: 'request.headers[x-blocked]', values: ['1'] }] }])], [[frontend, cart, 'any request', 'cart-callers', '', '']]],
    ['a DENY rule with the caller and a JWT principal in one entry denies the caller', [allowFrontend, deny('cart-deny-jwt', [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend'], notRequestPrincipals: ['*'] } }] }])], []],
    [
      'a DENY rule with a port and a method in one entry denies that port, which netatlas does not check',
      [allowFrontend, deny('cart-deny-port', [{ to: [{ operation: { ports: ['8080'], methods: ['DELETE'] } }] }])],
      [[frontend, cart, 'any request', 'cart-callers unless cart-deny-port', DEPENDS, '']],
    ],
  ])('ambient %#: %s', (_name, ps, expected) => {
    expect(ambient(...ps)).toEqual(expected);
  });
});

// cart's first pod is the canary, its other two stable, each under its own ALLOW policy: frontend may call
// the stable pods only and api the canary only, so neither pair is refused as a whole. The callers neither
// admits are refused by every pod, and are listed.
it('lists a pair as refused only when Istio refuses it on every pod of the callee', () => {
  const canary = 'cart-6d5f7c9b8-4xkqz';
  const twoTracks: ClusterResources = withPolicies(
    { ...SHOP, pods: SHOP.pods.map((p) => (p.workload.name === 'cart' ? { ...p, labels: { ...p.labels, track: p.name === canary ? 'canary' : 'stable' } } : p)) },
    changed('cart-callers', (spec) => ({ ...spec, selector: { matchLabels: { app: 'cart', track: 'stable' } } })),
    authorizationPolicy('shop', 'cart-canary-callers', {
      selector: { matchLabels: { app: 'cart', track: 'canary' } },
      action: 'ALLOW',
      rules: [{ from: [{ source: { principals: ['cluster.local/ns/payments/sa/api'] } }] }],
    }),
  );
  expect(evaluateAuthorizationPolicies(twoTracks).denied.filter((p) => p.to === cart)).toStrictEqual([
    { from: gateway, to: cart },
    { from: coredns, to: cart },
    { from: postgres, to: cart },
    { from: recommender, to: cart },
  ]);
});

// Calls into a workload whose Service or pods use a waypoint. A caller in ambient mode may reach it through the
// waypoint, where Istio judges a call in two steps: the policies attached at the waypoint, with the caller's identity,
// then the workload's selector policies, as ztunnel applies them, with the waypoint's identity ("Waypoint proxies do not
// impersonate the identity of the source workload", https://istio.io/latest/docs/ambient/usage/l4-policy/). A pair is
// refused only when every way in its caller may take refuses it, and each edge says which way in it is about. A caller
// with a sidecar or outside the mesh skips the waypoint ("Inbound",
// https://istio.io/latest/docs/ambient/architecture/data-plane/), so its calls are judged as before. The waypoint is such
// a caller: its pods run a proxy of their own, and the callee sees the waypoint's own identity, so a selector policy
// that does not admit it refuses it like any other caller.
describe('calls into a workload behind a waypoint', () => {
  /** The edges into one callee: from, to, label, policies, depends, plain text, and the way in they say. */
  const throughRows = (r: ClusterResources, to: string) =>
    evaluateAuthorizationPolicies(r)
      .edges.filter((e) => e.to === to)
      .map((e) => [e.from, e.to, e.label, policiesOf(e), e.depends ?? '', e.plainText ?? '', e.way ?? '']);
  /** A waypoint for all traffic, with waypoint-frontend: a caller in ambient mode passes it whichever address it calls. */
  const allTraffic = withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_FRONTEND);
  /** The way in of a call through the waypoint to recommender's Service. */
  const THROUGH_SERVICE = 'through waypoint shop / waypoint, to Service recommender';
  /** `r` with the pods of one workload in this mesh mode. */
  const withMeshOf = (r: ClusterResources, workload: string, mesh: Mesh): ClusterResources => ({ ...r, pods: r.pods.map((p) => (p.workload.name === workload ? { ...p, mesh } : p)) });
  /** `r` as the reader gives it when the role may not list this kind: none of it, and the kind in readErrors. */
  const refusing = (r: ClusterResources, kind: 'gateways' | 'services' | 'serviceentries'): ClusterResources => ({
    ...r,
    ...(kind === 'gateways' ? { gateways: [] } : kind === 'services' ? { services: [] } : { serviceEntries: [] }),
    readErrors: [{ kind, reason: 'forbidden' }],
  });
  /** frontend into recommender neither refused for certain nor let in every way, so a recorded call of it is not judged. */
  const FRONTEND_NOT_CERTAIN = { refused: [], waysDisagree: [frontend] };
  /** `r` with one workload's pods run with a sidecar, and labelled as Istio labels the pods of the Gateway it deploys for `gatewayName`. */
  const withSidecar = (r: ClusterResources, workload: string, gatewayName?: string): ClusterResources => ({
    ...r,
    pods: r.pods.map((p) =>
      p.workload.name === workload ? { ...p, mesh: 'sidecar' as const, labels: { ...p.labels, ...(gatewayName ? { 'gateway.networking.k8s.io/gateway-name': gatewayName } : {}) } } : p,
    ),
  });
  /** AMBIENT_SHOP, which runs no waypoint, with recommender-deny-frontend, in a cluster that serves no Gateway API. */
  const noApiDeny: ClusterResources = { ...withPolicies(AMBIENT_SHOP, RECOMMENDER_DENY_FRONTEND), gateways: 'not-installed', gatewayClasses: 'not-installed' };
  const getRecommend = { ...FRONTEND_ONLY, to: [{ operation: { methods: ['GET'], paths: ['/recommend'] } }] };
  const recommenderGetAtService = authorizationPolicy('shop', 'recommender-get-at-service', { targetRefs: [{ group: '', kind: 'Service', name: 'recommender' }], rules: [getRecommend] });
  const recommenderGetBySelector = authorizationPolicy('shop', 'recommender-get-by-selector', { selector: { matchLabels: { app: 'recommender' } }, rules: [getRecommend] });
  const postgresApi = authorizationPolicy('payments', 'postgres-api', { selector: { matchLabels: { app: 'postgres' } }, rules: [{ from: [{ source: { principals: ['cluster.local/ns/payments/sa/api'] } }] }] });
  const recommenderForIngress = authorizationPolicy('shop', 'recommender-for-ingress', {
    targetRefs: [{ group: '', kind: 'Service', name: 'recommender' }],
    rules: [{ from: [{ source: { principals: ['cluster.local/ns/ingress/sa/gateway'] } }] }],
  });
  /**
   * WAYPOINT_SHOP with recommender's Service carrying `labels`, and the gateway an ingress gateway with a proxy: its pods
   * carry the name of their Gateway, shop-ingress, as Istio labels the pods it deploys for one, and run a sidecar.
   */
  const ingressThrough = (labels: Labels): ClusterResources => ({
    ...withServices(WAYPOINT_SHOP, service('shop', 'recommender', { app: 'recommender' }, labels)),
    pods: WAYPOINT_SHOP.pods.map((p) => (p.workload.name === 'gateway' ? { ...p, mesh: 'sidecar' as const, labels: { ...p.labels, 'gateway.networking.k8s.io/gateway-name': 'shop-ingress' } } : p)),
  });
  /** A selector policy that admits the gateway and the waypoint, by their identities. */
  const recommenderGatewayAndWaypoint = authorizationPolicy('shop', 'recommender-gateway-and-waypoint', {
    selector: { matchLabels: { app: 'recommender' } },
    rules: [{ from: [{ source: { principals: ['cluster.local/ns/ingress/sa/gateway', 'cluster.local/ns/shop/sa/waypoint'] } }] }],
  });
  /** A selector policy that admits the waypoint's identity alone, on port 8080, which ztunnel can read. */
  const requireWaypointOn8080 = authorizationPolicy('shop', 'require-waypoint-on-8080', {
    selector: { matchLabels: { app: 'recommender' } },
    rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/waypoint'] } }], to: [{ operation: { ports: ['8080'] } }] }],
  });
  /** WAYPOINT_SHOP with a second pod of its waypoint that runs as another service account, as while a rollout changes it. */
  const twoWaypointAccounts: ClusterResources = {
    ...WAYPOINT_SHOP,
    pods: WAYPOINT_SHOP.pods.flatMap((p) => (p.workload.name === 'waypoint' ? [p, { ...p, name: 'waypoint-7d9b8c6f4-k5r2n', serviceAccount: 'waypoint-next' }] : [p])),
  };
  /** WAYPOINT_SHOP with a second Service of recommender, recommender-admin, which uses the same waypoint by its namespace's label. */
  const twoServices = withServices(WAYPOINT_SHOP, service('shop', 'recommender-admin', { app: 'recommender' }));
  const recommenderAdminAtService = authorizationPolicy('shop', 'recommender-admin-at-service', { targetRefs: [{ group: '', kind: 'Service', name: 'recommender-admin' }], rules: [FRONTEND_ONLY] });

  it.each<[string, ClusterResources, string[][], string[]]>([
    // The pairing of the rows below: the same mesh with no waypoint, where ztunnel applies recommender-frontend to every caller.
    ['a selector policy, and no waypoint', withPolicies(AMBIENT_SHOP, RECOMMENDER_FRONTEND), [[frontend, recommender, 'any request', 'recommender-frontend', '', '', '']], [gateway, coredns, api, postgres, cart]],
    // The policy at the Service admits frontend alone through the waypoint, and nothing decides the calls straight to the
    // pods, so every caller still gets in that way and no pair is refused.
    ['a policy at its Service only', withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE), [[frontend, recommender, 'any request', 'recommender-at-service', '', '', THROUGH_SERVICE]], []],
    // Through the waypoint require-waypoint sees the waypoint's identity and admits it, so frontend gets in; straight to
    // the pods it admits the waypoint's own calls alone. The other callers are refused both ways, as with no waypoint.
    [
      'a policy at its Service, and the selector policy Istio advises',
      withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE, REQUIRE_WAYPOINT),
      [
        [frontend, recommender, 'any request', 'recommender-at-service,require-waypoint', '', '', THROUGH_SERVICE],
        [waypointId, recommender, 'any request', 'require-waypoint', '', '', ''],
      ],
      [gateway, coredns, api, postgres, cart],
    ],
    // The waypoint reads the whole rule, method and path included, so frontend gets in for that request.
    ['a policy at its Service that names a method and a path', withPolicies(WAYPOINT_SHOP, recommenderGetAtService), [[frontend, recommender, 'GET /recommend', 'recommender-get-at-service', '', '', THROUGH_SERVICE]], []],
    // Its pairing: ztunnel drops an ALLOW rule that names a method or a path, so the same rule by a selector admits nobody.
    ['the same rule by a selector, and no waypoint', withPolicies(AMBIENT_SHOP, recommenderGetBySelector), [], [gateway, coredns, api, postgres, cart, frontend]],
    // Through the waypoint recommender-frontend sees the waypoint's identity and refuses every call; straight to the pods
    // it admits frontend alone, and refuses the waypoint's own calls too.
    [
      'a selector policy, with calls straight to the pods beside those through the waypoint',
      withPolicies(WAYPOINT_SHOP, RECOMMENDER_FRONTEND),
      [[frontend, recommender, 'any request', 'recommender-frontend', '', '', 'straight to its pods']],
      [gateway, coredns, api, postgres, cart, waypointId],
    ],
    // A caller with a sidecar skips the waypoint, so the policy at the Service never meets frontend's calls; with
    // require-waypoint they are refused at the pods ("Sidecar mode workloads bypass the waypoint",
    // https://istio.io/latest/docs/ambient/migrate/migrate-policies/).
    ['frontend with a sidecar, and a policy at its Service', withPolicies(withMeshOf(WAYPOINT_SHOP, 'frontend', 'sidecar'), RECOMMENDER_AT_SERVICE), [], []],
    [
      'frontend with a sidecar, a policy at its Service, and the selector policy Istio advises',
      withPolicies(withMeshOf(WAYPOINT_SHOP, 'frontend', 'sidecar'), RECOMMENDER_AT_SERVICE, REQUIRE_WAYPOINT),
      [[waypointId, recommender, 'any request', 'require-waypoint', '', '', '']],
      [gateway, coredns, api, postgres, cart, frontend],
    ],
    // A caller in ambient mode passes the waypoint whichever address it calls, so the two ways in through it are one
    // edge; the callers outside the mesh and with a sidecar skip it, and nothing refuses them at the pods.
    ['a policy at a waypoint for all traffic', allTraffic, [[frontend, recommender, 'any request', 'waypoint-frontend', '', '', 'through waypoint shop / waypoint']], [api, postgres, cart]],
    // Through the waypoint the gateway gets in, and straight to the pods require-waypoint refuses it. Which way it takes
    // is istiod's ENABLE_INGRESS_WAYPOINT_ROUTING, which netatlas does not read, so the pair is not refused and its edge
    // depends on the request.
    [
      'an ingress gateway that may pass the waypoint, a policy at its Service for it, and the selector policy Istio advises',
      withPolicies(ingressThrough({ 'istio.io/ingress-use-waypoint': 'true' }), recommenderForIngress, REQUIRE_WAYPOINT),
      [
        [gateway, recommender, 'any request', 'recommender-for-ingress,require-waypoint', DEPENDS, '', `${THROUGH_SERVICE}, if istiod sends ingress calls through waypoints`],
        [waypointId, recommender, 'any request', 'require-waypoint', '', '', ''],
      ],
      [coredns, api, postgres, cart, frontend],
    ],
    // The gateway gets in both ways: straight to the pods, and through the waypoint, where nothing is attached and the pods
    // admit the waypoint's identity. Both ways give the same answer, so it holds whichever way istiod sends the call, and
    // neither line depends on the request. The callers in ambient mode get in through the waypoint alone.
    [
      'an ingress gateway that may pass the waypoint, and a selector policy that admits it and the waypoint: its ways agree',
      withPolicies(ingressThrough({ 'istio.io/ingress-use-waypoint': 'true' }), recommenderGatewayAndWaypoint),
      [
        [gateway, recommender, 'any request', 'recommender-gateway-and-waypoint', '', '', 'straight to its pods'],
        [gateway, recommender, 'any request', 'recommender-gateway-and-waypoint', '', '', `${THROUGH_SERVICE}, if istiod sends ingress calls through waypoints`],
        [api, recommender, 'any request', 'recommender-gateway-and-waypoint', '', '', THROUGH_SERVICE],
        [postgres, recommender, 'any request', 'recommender-gateway-and-waypoint', '', '', THROUGH_SERVICE],
        [cart, recommender, 'any request', 'recommender-gateway-and-waypoint', '', '', THROUGH_SERVICE],
        [frontend, recommender, 'any request', 'recommender-gateway-and-waypoint', '', '', THROUGH_SERVICE],
        [waypointId, recommender, 'any request', 'recommender-gateway-and-waypoint', '', '', ''],
      ],
      [coredns],
    ],
    // Through the waypoint the policy at the Service and the selector policy let the gateway in; straight to the pods the
    // selector policy alone does. The ways name different policies, and which one the gateway takes is istiod's setting,
    // so every line from it depends on the request, the one straight to the pods too.
    [
      'an ingress gateway that may pass the waypoint, a policy at its Service for it, and a selector policy that admits it and the waypoint: its ways differ',
      withPolicies(ingressThrough({ 'istio.io/ingress-use-waypoint': 'true' }), recommenderForIngress, recommenderGatewayAndWaypoint),
      [
        [gateway, recommender, 'any request', 'recommender-gateway-and-waypoint', DEPENDS, '', 'straight to its pods'],
        [gateway, recommender, 'any request', 'recommender-for-ingress,recommender-gateway-and-waypoint', DEPENDS, '', `${THROUGH_SERVICE}, if istiod sends ingress calls through waypoints`],
        [waypointId, recommender, 'any request', 'recommender-gateway-and-waypoint', '', '', ''],
      ],
      [coredns, api, postgres, cart, frontend],
    ],
    // require-waypoint admits one of the two identities the waypoint's pods run as, and netatlas cannot tell which pod a
    // call passes. So frontend's call through the waypoint, which the policy at the Service lets in, depends on the
    // request: neither allowed nor refused. Straight to the pods, the waypoint's pods that run as the account
    // require-waypoint names get in, so the waypoint's pair is not refused.
    [
      'a waypoint whose pods run as two service accounts, a policy at its Service, and the selector policy Istio advises for one of them',
      withPolicies(twoWaypointAccounts, RECOMMENDER_AT_SERVICE, REQUIRE_WAYPOINT),
      [
        [frontend, recommender, 'any request', 'recommender-at-service,require-waypoint', DEPENDS, '', THROUGH_SERVICE],
        [waypointId, recommender, 'any request', 'require-waypoint', '', '', ''],
      ],
      [gateway, coredns, api, postgres, cart],
    ],
    // netatlas sees no pod of the waypoint, so it does not know the identity require-waypoint asks for: frontend's call
    // through the waypoint depends on the request, and is never allowed on a guessed identity.
    [
      'a waypoint with no pod netatlas sees, a policy at its Service, and the selector policy Istio advises',
      withPolicies(WAYPOINT_UNSEEN, RECOMMENDER_AT_SERVICE, REQUIRE_WAYPOINT),
      [[frontend, recommender, 'any request', 'recommender-at-service,require-waypoint', DEPENDS, '', THROUGH_SERVICE]],
      [gateway, coredns, api, postgres, cart],
    ],
    // recommender's pods run outside the mesh, so no proxy of them applies recommender-frontend: through the waypoint the
    // policy at its Service alone decides, and nothing decides the calls straight to the pods.
    [
      'recommender outside the mesh, a policy at its Service, and a selector policy no proxy of it enforces',
      withPolicies(withMeshOf(WAYPOINT_SHOP, 'recommender', 'none'), RECOMMENDER_AT_SERVICE, RECOMMENDER_FRONTEND),
      [[frontend, recommender, 'any request', 'recommender-at-service', '', '', THROUGH_SERVICE]],
      [],
    ],
    // The policy at the Service lets frontend in for any request, and the selector policy then admits the waypoint's
    // identity on port 8080 alone, so the line says what the second step lets in.
    [
      'a policy at its Service for any request, and a selector policy that admits the waypoint on one port',
      withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE, requireWaypointOn8080),
      [
        [frontend, recommender, 'port 8080', 'recommender-at-service,require-waypoint-on-8080', '', '', THROUGH_SERVICE],
        [waypointId, recommender, 'port 8080', 'require-waypoint-on-8080', '', '', ''],
      ],
      [gateway, coredns, api, postgres, cart],
    ],
    // Both steps name some requests, and only those both name get in, which no one label says: the line keeps what the
    // policy at the Service names, and depends on the request.
    [
      'a policy at its Service that names a method and a path, and a selector policy that admits the waypoint on one port',
      withPolicies(WAYPOINT_SHOP, recommenderGetAtService, requireWaypointOn8080),
      [
        [frontend, recommender, 'GET /recommend', 'recommender-get-at-service,require-waypoint-on-8080', DEPENDS, '', THROUGH_SERVICE],
        [waypointId, recommender, 'port 8080', 'require-waypoint-on-8080', '', '', ''],
      ],
      [gateway, coredns, api, postgres, cart],
    ],
    // Each of recommender's two Services has its own policy for frontend at the same waypoint. The two ways through the
    // waypoint let frontend in by different policies, so each keeps its own line.
    [
      'two Services that use the waypoint, each with its own policy for frontend',
      withPolicies(twoServices, RECOMMENDER_AT_SERVICE, recommenderAdminAtService),
      [
        [frontend, recommender, 'any request', 'recommender-at-service', '', '', THROUGH_SERVICE],
        [frontend, recommender, 'any request', 'recommender-admin-at-service', '', '', 'through waypoint shop / waypoint, to Service recommender-admin'],
      ],
      [],
    ],
    // One policy at the waypoint decides both ways alike, so they are one line.
    ['two Services that use the waypoint, and one policy at the waypoint for frontend', withPolicies(twoServices, WAYPOINT_FRONTEND), [[frontend, recommender, 'any request', 'waypoint-frontend', '', '', 'through waypoint shop / waypoint']], []],
  ])('into recommender: %s', (_name, r, edges, denied) => {
    expect([throughRows(r, recommender), deniedInto(r, recommender)]).toStrictEqual([edges, denied]);
  });

  // A waypoint of another namespace: payments/postgres's Service uses the waypoint of shop.
  it.each<[string, ClusterResources, string[][], string[]]>([
    [
      'a policy at the waypoint of another namespace',
      withPolicies(POSTGRES_THROUGH_SHOP, WAYPOINT_API),
      [[api, postgres, 'any request', 'waypoint-api', '', '', 'through waypoint shop / waypoint, to Service postgres']],
      [],
    ],
    // Its pairing: the same rule by a selector, and no waypoint.
    ['the same rule by a selector, and no waypoint', withPolicies(AMBIENT_SHOP, postgresApi), [[api, postgres, 'any request', 'postgres-api', '', '', '']], [gateway, coredns, cart, frontend, recommender]],
  ])('into postgres: %s', (_name, r, edges, denied) => {
    expect([throughRows(r, postgres), deniedInto(r, postgres)]).toStrictEqual([edges, denied]);
  });

  // ztunnel sends a call addressed to a Service through that Service's waypoint, and through the pod's waypoint only a
  // call addressed to the pod itself (src/proxy/outbound.rs, ztunnel 1.32.0). So a Service with a cluster IP and no
  // waypoint is a way straight to every pod it reaches, whatever other pods it reaches or leaves out, and a pair is
  // refused for certain only where every pod of the callee refuses it every way in. A Service with no selector reaches
  // the pods its EndpointSlices name, in any namespace, and no other. A Service with no cluster IP (headless, or an
  // ExternalName) is no way straight: a call to it is addressed to a pod, and passes the pod's waypoint.
  describe('the ways straight to some of its pods, by Services that use no waypoint', () => {
    /** WAYPOINT_FOR_ALL with recommender's two pods, slot a and slot b, these Services, and the DENY at the waypoint. */
    const twoSlots = (...services: readonly ServiceInfo[]): ClusterResources =>
      withPolicies(
        withServices(recommenderAs(WAYPOINT_FOR_ALL, ['recommender-8f6b5d4c7-z5p9k', { slot: 'a' }], ['recommender-8f6b5d4c7-c4n7r', { slot: 'b' }]), ...services),
        WAYPOINT_DENY_FRONTEND,
      );
    /**
     * WAYPOINT_SHOP with a waypoint for calls to pods alone, so no Service of shop uses it and recommender's pods do, and
     * recommender's two ReplicaSets each with its own Service, as a progressive rollout makes them: no Service selects
     * every pod of recommender.
     */
    const twoReplicaSets: ClusterResources = withPolicies(
      withServices(
        {
          ...recommenderAs(
            withGateways(WAYPOINT_SHOP, gatewayObject('shop', 'waypoint', { labels: { 'istio.io/waypoint-for': 'workload' } })),
            ['recommender-8f6b5d4c7-z5p9k', { 'pod-template-hash': '8f6b5d4c7' }],
            ['recommender-6d9c7b8f5-q8w3n', { 'pod-template-hash': '6d9c7b8f5' }],
          ),
          services: WAYPOINT_SHOP.services.filter((s) => s.name !== 'recommender'),
        },
        service('shop', 'recommender-stable', { app: 'recommender', 'pod-template-hash': '8f6b5d4c7' }),
        service('shop', 'recommender-canary', { app: 'recommender', 'pod-template-hash': '6d9c7b8f5' }),
      ),
      WAYPOINT_DENY_FRONTEND,
    );
    const noWaypoint = { 'istio.io/use-waypoint': 'none' };
    /** `r` with an EndpointSlice of the Service legacy of `namespace` that names recommender's pod, slot a where it has two. */
    const legacyReaches = (r: ClusterResources, namespace = 'shop'): ClusterResources =>
      withEndpointSlices(r, endpointSlice(namespace, 'legacy-1', 'legacy', [['shop', 'recommender-8f6b5d4c7-z5p9k']]));

    it.each<[string, ClusterResources, string[]]>([
      // frontend's call to recommender-a passes no waypoint and reaches slot a straight, where nothing refuses it.
      ['a Service that selects one pod of two and uses no waypoint: frontend reaches that pod straight', twoSlots(service('shop', 'recommender-a', { slot: 'a' }, noWaypoint)), []],
      // Each pod is reached straight through the Service of its ReplicaSet, which uses no waypoint.
      ['a Service per ReplicaSet and none that selects every pod: frontend reaches each pod straight', twoReplicaSets, []],
      // A call to legacy passes no waypoint and reaches slot a, named by its EndpointSlice, where nothing refuses it.
      [
        'a Service with a cluster IP and no selector, which uses no waypoint, whose EndpointSlice names one pod: frontend reaches that pod straight',
        legacyReaches(twoSlots(legacyOf('shop', noWaypoint))),
        [],
      ],
      // The pairing: with no EndpointSlice, legacy reaches no pod, and every way in passes the waypoint.
      ['a Service with a cluster IP and no selector, which uses no waypoint, that no EndpointSlice names: frontend is refused', twoSlots(legacyOf('shop', noWaypoint)), [frontend]],
      // The pairing: with no cluster IP, a call to legacy is addressed to a pod and passes the pod's waypoint.
      ['a Service with no cluster IP and no selector, as an ExternalName Service is: frontend is refused', twoSlots(service('shop', 'legacy', {}, noWaypoint, true)), [frontend]],
      // A call to recommender-a passes waypoint-b, where nothing is attached, and the pods then admit waypoint-b's identity.
      [
        'a Service that selects one pod of two and uses a second waypoint: frontend gets in through that waypoint',
        withGateways(twoSlots(service('shop', 'recommender-a', { slot: 'a' }, { 'istio.io/use-waypoint': 'waypoint-b' })), gatewayObject('shop', 'waypoint-b')),
        [],
      ],
    ])('into recommender: %s', (_name, r, denied) => {
      expect(deniedInto(r, recommender)).toStrictEqual(denied);
    });

    // recommender's pods use the waypoint by their own label, and its only Service is headless with no label of its own:
    // every call to recommender is addressed to a pod and passes the waypoint, which refuses frontend's calls, so no edge
    // says frontend reaches the pods straight. The pods' selector policy then sees the waypoint's identity, not the caller's,
    // and refuses every other caller in ambient mode.
    it('into recommender: a headless Service, and pods that use a waypoint for calls to pods: no way straight, and frontend is refused', () => {
      const r = withPolicies(
        withServices(
          recommenderAs({ ...WAYPOINT_FOR_ALL, namespaces: AMBIENT_SHOP.namespaces }, ['recommender-8f6b5d4c7-z5p9k', { 'istio.io/use-waypoint': 'waypoint' }]),
          service('shop', 'recommender', { app: 'recommender' }, {}, true),
        ),
        RECOMMENDER_FRONTEND,
        WAYPOINT_DENY_FRONTEND,
      );

      expect([throughRows(r, recommender), deniedInto(r, recommender)]).toStrictEqual([[], [gateway, coredns, api, postgres, cart, frontend, waypointId]]);
    });

    // A Service with a cluster IP and no selector that names a waypoint sends its calls through that waypoint to the
    // pods its EndpointSlices name, in any namespace. Where nothing at that waypoint refuses a caller, the call reaches
    // the pod carrying the waypoint's identity, not the caller's ("Waypoint proxies do not impersonate the identity of
    // the source workload", https://istio.io/latest/docs/ambient/usage/l4-policy/). So neither a DENY at the pods' own
    // waypoint nor a selector policy that names the caller refuses that call, where an EndpointSlice names
    // recommender's pod; where none does, the Service reaches no pod of it. With no cluster IP, a call to it is
    // addressed to a pod and passes the pod's waypoint.
    describe('a Service with no selector that names a waypoint', () => {
      const useB = { 'istio.io/use-waypoint': 'waypoint-b' };
      /** WAYPOINT_FOR_ALL with the DENY at shop/waypoint, a second waypoint, shop/waypoint-b, where nothing is attached, and these Services. */
      const throughB = (...services: readonly ServiceInfo[]): ClusterResources =>
        withPolicies(withGateways(withServices(WAYPOINT_FOR_ALL, ...services), gatewayObject('shop', 'waypoint-b')), WAYPOINT_DENY_FRONTEND);
      /** `r` with recommender's pod and Service on no waypoint, and recommender-deny-frontend, which closes it to frontend. */
      const closedBySelector = (r: ClusterResources): ClusterResources => withPolicies(recommenderWithoutWaypoint(r), RECOMMENDER_DENY_FRONTEND);

      it.each<[string, ClusterResources, string[]]>([
        // The pairing: every way in to recommender passes the waypoint, whose DENY refuses frontend.
        ['its pods use the waypoint, and no Service with no selector: frontend is refused', throughB(), [frontend]],
        // A call to legacy passes waypoint-b, where nothing refuses it, and reaches recommender's pod, which legacy's
        // EndpointSlice names and which has no selector policy.
        [
          "its pods use the waypoint, and a Service with a cluster IP and no selector, whose EndpointSlice names recommender's pod, uses a second one: frontend is not refused",
          legacyReaches(throughB(legacyOf('shop', useB))),
          [],
        ],
        // The pairing: with no EndpointSlice, legacy reaches no pod.
        ['its pods use the waypoint, and a Service with a cluster IP and no selector that no EndpointSlice names uses a second one: frontend is refused', throughB(legacyOf('shop', useB)), [frontend]],
        // The pairing: the one way in goes straight to the pods, where recommender-deny-frontend sees frontend's identity.
        ['its pods use no waypoint and a selector DENY names frontend, and no Service with no selector: frontend is refused', closedBySelector(throughB()), [frontend]],
        // A call to legacy passes waypoint-b, where nothing refuses it, and reaches the pod legacy's EndpointSlice
        // names with waypoint-b's identity, which recommender-deny-frontend does not name.
        [
          "its pods use no waypoint and a selector DENY names frontend, and a Service with a cluster IP and no selector, whose EndpointSlice names recommender's pod, uses a waypoint: frontend is not refused",
          legacyReaches(closedBySelector(throughB(legacyOf('shop', useB)))),
          [],
        ],
        [
          'its pods use no waypoint and a selector DENY names frontend, and a Service with a cluster IP and no selector that no EndpointSlice names uses a waypoint: frontend is refused',
          closedBySelector(throughB(legacyOf('shop', useB))),
          [frontend],
        ],
        ['a Service with no cluster IP and no selector uses a second waypoint: frontend is refused', throughB(service('shop', 'legacy', {}, useB, true)), [frontend]],
        // legacy of payments uses waypoint-b of payments, where nothing refuses frontend, and reaches recommender's pod
        // through its EndpointSlice, with waypoint-b's identity.
        [
          "a Service of another namespace, with a cluster IP and no selector, whose EndpointSlice names recommender's pod, uses a waypoint there: frontend is not refused",
          legacyReaches(withPolicies(withGateways(withServices(WAYPOINT_FOR_ALL, legacyOf('payments', useB)), gatewayObject('payments', 'waypoint-b')), WAYPOINT_DENY_FRONTEND), 'payments'),
          [],
        ],
        [
          'a Service of another namespace, with a cluster IP and no selector, that no EndpointSlice names, uses a waypoint there: frontend is refused',
          withPolicies(withGateways(withServices(WAYPOINT_FOR_ALL, legacyOf('payments', useB)), gatewayObject('payments', 'waypoint-b')), WAYPOINT_DENY_FRONTEND),
          [frontend],
        ],
      ])('into recommender: %s', (_name, r, denied) => {
        expect(deniedInto(r, recommender)).toStrictEqual(denied);
      });

      // The waypoint refuses frontend on the ways through it, and the way through legacy, which reaches recommender's
      // pod where legacy's EndpointSlice names it, lets it in. The pair is then among those whose ways disagree, so a
      // call Kubescape saw from frontend to recommender is not evaluated.
      it.each<[string, ClusterResources, string[]]>([
        // The pairing: every way in refuses frontend, so the ways agree.
        ['its pods use the waypoint, and no Service with no selector: none', throughB(), []],
        [
          "its pods use the waypoint, and a Service with a cluster IP and no selector, whose EndpointSlice names recommender's pod, uses a second one: frontend",
          legacyReaches(throughB(legacyOf('shop', useB))),
          [frontend],
        ],
        ['its pods use the waypoint, and a Service with a cluster IP and no selector that no EndpointSlice names uses a second one: none', throughB(legacyOf('shop', useB)), []],
      ])('the pairs into recommender whose ways disagree: %s', (_name, r, waysDisagree) => {
        expect(disagreeInto(r, recommender)).toStrictEqual(waysDisagree);
      });

      /** recommender's pods and Service on no waypoint with recommender-deny-frontend, and legacy on waypoint-b, whose EndpointSlice names recommender's pod. */
      const legacyOnBNamingRecommender = legacyReaches(closedBySelector(throughB(legacyOf('shop', useB))));

      // While the role may not read Services, netatlas cannot read legacy's labels, so the call to legacy, which its
      // EndpointSlice sends to recommender's pod, may pass a waypoint whose identity recommender-deny-frontend does not
      // name, as it does where the Services are read.
      it.each<[string, ClusterResources, { refused: string[]; waysDisagree: string[] }]>([
        ['the Services read: frontend is not refused for certain', legacyOnBNamingRecommender, { refused: [], waysDisagree: [api, postgres, cart, frontend] }],
        ['the Services refused: frontend is not refused for certain', refusing(legacyOnBNamingRecommender, 'services'), FRONTEND_NOT_CERTAIN],
      ])("into recommender, its pods closed to frontend by a selector DENY, by a Service on a waypoint whose EndpointSlice names recommender's pod: %s", (_name, r, expected) => {
        expect({ refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
      });

      /** edge-gw, a Gateway of class edge, whose enforcement netatlas does not read. */
      const edgeGateway = gatewayObject('shop', 'edge-gw', { className: 'edge', labels: {}, listeners: [{ name: 'http', port: 80, protocol: 'HTTP', from: 'Same' }] });
      /** `r` with the class edge beside istiod's waypoint class. */
      const withEdgeClass = (r: ClusterResources): ClusterResources => ({ ...r, gatewayClasses: [ISTIO_WAYPOINT_CLASS, { name: 'edge', controllerName: 'example.net/edge-controller', labels: {} }] });
      const EDGE_REASON = "its waypoint shop / edge-gw is a Gateway of class edge, which Istio's waypoint controller does not run, and netatlas does not read what it enforces";
      const CANARY_REASON = 'its Service legacy sends a share of its calls to a second waypoint, shop / waypoint-c (istio.io/use-waypoint-canary)';
      /** WAYPOINT_FOR_ALL with legacy on waypoint-b, which sends a share of its calls to its canary waypoint-c. */
      const canaryLegacy = withGateways(
        withServices(WAYPOINT_FOR_ALL, legacyOf('shop', { 'istio.io/use-waypoint': 'waypoint-b', 'istio.io/use-waypoint-canary': 'waypoint-c' })),
        gatewayObject('shop', 'waypoint-b'),
        gatewayObject('shop', 'waypoint-c'),
      );

      /** WAYPOINT_FOR_ALL with the DENY at shop/waypoint, and legacy on edge-gw. */
      const legacyOnEdge = withEdgeClass(withPolicies(withGateways(withServices(WAYPOINT_FOR_ALL, legacyOf('shop', { 'istio.io/use-waypoint': 'edge-gw' })), edgeGateway), WAYPOINT_DENY_FRONTEND));

      // legacy names edge-gw, so netatlas cannot tell whether a waypoint takes the calls to legacy, and the way through
      // legacy into the pod its EndpointSlice names is one it cannot judge: frontend's ways disagree, and the reason is
      // the one legacy's binding gives, about legacy. With no EndpointSlice, legacy reaches no pod of recommender.
      it.each<[string, ClusterResources, { notKnown: { service?: string; reason: string }[]; refused: string[]; waysDisagree: string[] }]>([
        [
          "its EndpointSlice names recommender's pod: the reason names it, and frontend is not refused for certain",
          legacyReaches(legacyOnEdge),
          { notKnown: [{ service: 'legacy', reason: EDGE_REASON }], refused: [], waysDisagree: [frontend] },
        ],
        ['no EndpointSlice: no reason, and frontend is refused', legacyOnEdge, { notKnown: [], refused: [frontend], waysDisagree: [] }],
      ])('into recommender, by a Service with no selector whose waypoint netatlas cannot tell: %s', (_name, r, expected) => {
        expect({ notKnown: workloadWays(r, recommender).notKnown, refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
      });

      // Where netatlas cannot tell legacy's waypoint, legacy still sends its calls through a proxy whose policies netatlas
      // does not judge: a share to waypoint-b and the rest to its canary, waypoint-c, or all to edge-gw. Nothing there
      // that netatlas knows of refuses frontend, and the call reaches the pod legacy's EndpointSlice names carrying
      // that proxy's identity, which neither waypoint-deny-frontend nor recommender-deny-frontend names. So frontend,
      // in ambient mode, is not refused for certain however recommender's own pods and Service are bound, a call of it
      // recorded is not judged, and recommender gives the reason legacy's binding gives, about legacy, as for a Service
      // whose waypoint netatlas cannot tell that selects the pods. With no EndpointSlice, legacy reaches no pod of it.
      it.each<[string, ClusterResources, { notKnown: { service?: string; reason: string }[]; refused: string[]; waysDisagree: string[] }]>([
        // The pairing: both waypoint-deny-frontend and recommender-deny-frontend refuse frontend every way in.
        [
          'no Service with no selector: frontend is refused',
          withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_DENY_FRONTEND, RECOMMENDER_DENY_FRONTEND),
          { notKnown: [], refused: [frontend], waysDisagree: [] },
        ],
        [
          "a Service with a cluster IP and no selector, on waypoint-b with the canary waypoint-c, whose EndpointSlice names recommender's pod: frontend is not refused for certain",
          legacyReaches(withPolicies(canaryLegacy, WAYPOINT_DENY_FRONTEND, RECOMMENDER_DENY_FRONTEND)),
          { notKnown: [{ service: 'legacy', reason: CANARY_REASON }], refused: [], waysDisagree: [frontend] },
        ],
        [
          'a Service with a cluster IP and no selector, on waypoint-b with the canary waypoint-c, that no EndpointSlice names: frontend is refused',
          withPolicies(canaryLegacy, WAYPOINT_DENY_FRONTEND, RECOMMENDER_DENY_FRONTEND),
          { notKnown: [], refused: [frontend], waysDisagree: [] },
        ],
        [
          "a Service with a cluster IP and no selector, on a Gateway of another class, whose EndpointSlice names recommender's pod: frontend is not refused for certain",
          legacyReaches(withPolicies(legacyOnEdge, RECOMMENDER_DENY_FRONTEND)),
          { notKnown: [{ service: 'legacy', reason: EDGE_REASON }], refused: [], waysDisagree: [frontend] },
        ],
        [
          'a Service with a cluster IP and no selector, on a Gateway of another class, that no EndpointSlice names: frontend is refused',
          withPolicies(legacyOnEdge, RECOMMENDER_DENY_FRONTEND),
          { notKnown: [], refused: [frontend], waysDisagree: [] },
        ],
        // recommender's pods and Service on no waypoint: the one way in that netatlas judges is straight to the pods.
        [
          "the canary Service, whose EndpointSlice names recommender's pod, and recommender's pods and Service on no waypoint: frontend is not refused for certain",
          legacyReaches(closedBySelector(withPolicies(canaryLegacy, WAYPOINT_DENY_FRONTEND))),
          { notKnown: [{ service: 'legacy', reason: CANARY_REASON }], refused: [], waysDisagree: [frontend] },
        ],
        [
          "the canary Service, that no EndpointSlice names, and recommender's pods and Service on no waypoint: frontend is refused",
          closedBySelector(withPolicies(canaryLegacy, WAYPOINT_DENY_FRONTEND)),
          { notKnown: [], refused: [frontend], waysDisagree: [] },
        ],
      ])('into recommender, by a Service with no selector whose waypoint netatlas cannot tell: %s', (_name, r, expected) => {
        expect({ notKnown: workloadWays(r, recommender).notKnown, refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
      });

      // Only a caller whose calls to a Service may pass a waypoint takes the way through legacy: a pod in ambient mode,
      // and an ingress gateway with a proxy where legacy asks for it (istio.io/ingress-use-waypoint). In WAYPOINT_FOR_ALL
      // gateway and coredns run outside the mesh, and the waypoint's own proxy calls pods straight: each has the one way
      // in straight to recommender's pods, where recommender-frontend refuses it for certain. frontend, cart, api and
      // postgres run in ambient mode: every way through shop/waypoint refuses them, as recommender-frontend refuses the
      // waypoint's identity, and the way through legacy, where its EndpointSlice names recommender's pod, reaches it
      // with the identity of waypoint-b, whose pods netatlas does not see, so it may let them in.
      describe('callers that never pass a waypoint, by recommender-frontend', () => {
        /** WAYPOINT_FOR_ALL with recommender-frontend, and legacy on waypoint-b with these labels. */
        const legacyOnB = (labels: Labels = {}): ClusterResources =>
          withPolicies(withGateways(withServices(WAYPOINT_FOR_ALL, legacyOf('shop', { ...useB, ...labels })), gatewayObject('shop', 'waypoint-b')), RECOMMENDER_FRONTEND);
        /** Every caller refused for certain, as with no Service with no selector. */
        const ALL_REFUSED = { refused: [gateway, coredns, api, postgres, cart, frontend, waypointId], waysDisagree: [] };

        it.each<[string, ClusterResources, { refused: string[]; waysDisagree: string[] }]>([
          // The pairing: no way in that netatlas cannot judge, so every caller is refused for certain.
          ['no Service with no selector', withPolicies(WAYPOINT_FOR_ALL, RECOMMENDER_FRONTEND), ALL_REFUSED],
          [
            "legacy on waypoint-b, its EndpointSlice naming recommender's pod: the callers in ambient mode are not refused for certain",
            legacyReaches(legacyOnB()),
            { refused: [gateway, coredns, waypointId], waysDisagree: [api, postgres, cart, frontend] },
          ],
          ['legacy on waypoint-b, with no EndpointSlice: every caller is refused for certain', legacyOnB(), ALL_REFUSED],
          [
            "legacy on waypoint-b, its EndpointSlice naming recommender's pod, and api with a sidecar: api is refused for certain",
            legacyReaches(withSidecar(legacyOnB(), 'api')),
            { refused: [gateway, coredns, api, waypointId], waysDisagree: [postgres, cart, frontend] },
          ],
          ['legacy on waypoint-b, with no EndpointSlice, and api with a sidecar: every caller is refused for certain', withSidecar(legacyOnB(), 'api'), ALL_REFUSED],
          [
            "legacy on waypoint-b, its EndpointSlice naming recommender's pod, and gateway an ingress gateway with a proxy that legacy does not ask to pass its waypoint: gateway is refused for certain",
            legacyReaches(withSidecar(legacyOnB(), 'gateway', 'shop-ingress')),
            { refused: [gateway, coredns, waypointId], waysDisagree: [api, postgres, cart, frontend] },
          ],
          [
            'legacy on waypoint-b, with no EndpointSlice, and gateway an ingress gateway with a proxy that legacy does not ask to pass its waypoint: every caller is refused for certain',
            withSidecar(legacyOnB(), 'gateway', 'shop-ingress'),
            ALL_REFUSED,
          ],
          [
            "legacy on waypoint-b, its EndpointSlice naming recommender's pod, and gateway an ingress gateway with a proxy that legacy asks to pass its waypoint: gateway is not refused for certain",
            legacyReaches(withSidecar(legacyOnB({ 'istio.io/ingress-use-waypoint': 'true' }), 'gateway', 'shop-ingress')),
            { refused: [coredns, waypointId], waysDisagree: [gateway, api, postgres, cart, frontend] },
          ],
          [
            'legacy on waypoint-b, with no EndpointSlice, and gateway an ingress gateway with a proxy that legacy asks to pass its waypoint: every caller is refused for certain',
            withSidecar(legacyOnB({ 'istio.io/ingress-use-waypoint': 'true' }), 'gateway', 'shop-ingress'),
            ALL_REFUSED,
          ],
          // While the role may not read Services, netatlas cannot read whether legacy asks ingress gateways to pass its
          // waypoint, so the way through legacy is one netatlas cannot judge that an ingress gateway may take too.
          [
            "legacy on waypoint-b, its EndpointSlice naming recommender's pod, and the Services refused: the callers in ambient mode are not refused for certain",
            refusing(legacyReaches(legacyOnB()), 'services'),
            { refused: [gateway, coredns, waypointId], waysDisagree: [api, postgres, cart, frontend] },
          ],
          [
            "legacy on waypoint-b, its EndpointSlice naming recommender's pod, the Services refused, and gateway an ingress gateway with a proxy: gateway is not refused for certain",
            refusing(legacyReaches(withSidecar(legacyOnB(), 'gateway', 'shop-ingress')), 'services'),
            { refused: [coredns, waypointId], waysDisagree: [gateway, api, postgres, cart, frontend] },
          ],
        ])('into recommender: %s', (_name, r, expected) => {
          expect({ refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
        });
      });
    });

    // An EndpointSlice may name a pod of any namespace, and Istio sends a call to its Service to that pod
    // (pilot/pkg/serviceregistry/ambient/workloads.go:798-848 and 1460-1497 at 1.32.0), so a Service of another
    // namespace is a way in like one that selects the pod. legacy of payments names no waypoint, so a call to it goes
    // straight to the pod.
    describe('the ways in by the EndpointSlices of a Service of another namespace', () => {
      /** WAYPOINT_FOR_ALL with the DENY at shop/waypoint, and legacy of payments, which uses no waypoint. */
      const paymentsLegacy = withPolicies(withServices(WAYPOINT_FOR_ALL, legacyOf('payments', {})), WAYPOINT_DENY_FRONTEND);

      // A call to legacy passes no waypoint and reaches recommender's pod, where no policy refuses frontend.
      it.each<[string, ClusterResources, string[]]>([
        ["a Service of another namespace whose EndpointSlice names recommender's pod, with no waypoint, is a way past a DENY at the waypoint", legacyReaches(paymentsLegacy, 'payments'), []],
        ['a Service of another namespace with no waypoint that no EndpointSlice names: frontend is refused', paymentsLegacy, [frontend]],
      ])('into recommender: %s', (_name, r, denied) => {
        expect(deniedInto(r, recommender)).toStrictEqual(denied);
      });

      /** paymentsLegacy with recommender's pod at 10.244.1.7. */
      const atAddress = withPodIps(paymentsLegacy, 'recommender-8f6b5d4c7-z5p9k', ['10.244.1.7']);
      /** The API server's own Service, which every cluster has, with a cluster IP and no selector. */
      const apiServer = service('default', 'kubernetes', {}, { component: 'apiserver', provider: 'kubernetes' });

      // legacy's EndpointSlice lists recommender's address and names no pod: ztunnel sends a call to legacy there in
      // plain text (src/proxy/outbound.rs:915, ztunnel 1.32.0), and the pod judges it with no identity
      // (src/proxy/inbound_passthrough.rs:156), which netatlas does not judge. So the waypoint's refusal of frontend is
      // not certain. An endpoint of the API server's own Service that names no pod is the API server's own address, and
      // no way in, whatever address it lists. Istio treats that Service as any other otherwise
      // (pilot/pkg/serviceregistry/ambient/workloads.go:805-848 at 1.32.0): a second slice labelled with its name,
      // which anyone who may create EndpointSlices in default can write, sends a call to kubernetes straight to the pod
      // it names.
      it.each<[string, ClusterResources, { refused: string[]; waysDisagree: string[] }]>([
        [
          "an EndpointSlice address that is recommender's address, with no pod named: frontend is not refused for certain",
          withEndpointSlices(atAddress, endpointSlice('payments', 'legacy-1', 'legacy', [], ['10.244.1.7'])),
          { refused: [], waysDisagree: [frontend] },
        ],
        [
          "the same address in the API server's own EndpointSlice: frontend is refused",
          withEndpointSlices(withServices(atAddress, apiServer), endpointSlice('default', 'kubernetes', 'kubernetes', [], ['10.244.1.7'])),
          { refused: [frontend], waysDisagree: [] },
        ],
        [
          "a second EndpointSlice of the API server's own Service that names recommender's pod: frontend is not refused for certain",
          withEndpointSlices(withServices(paymentsLegacy, apiServer), endpointSlice('default', 'kubernetes-extra', 'kubernetes', [['shop', 'recommender-8f6b5d4c7-z5p9k']])),
          { refused: [], waysDisagree: [frontend] },
        ],
      ])('into recommender: %s', (_name, r, expected) => {
        expect({ refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
      });

      // Without the EndpointSlices any Service may reach recommender's pod straight or through a waypoint netatlas does
      // not judge, a way only a caller in ambient mode, or an ingress gateway, may take. The selector DENY refuses
      // frontend and cart at the pod, so every way netatlas judges refuses frontend: only that way leaves its refusal
      // uncertain. cart, with a sidecar, goes straight to the pod, where the DENY refuses it for certain.
      it("EndpointSlices refused: an ambient caller's refusal is not certain, a sidecar caller's stays", () => {
        const recommenderDenyFrontendAndCart = authorizationPolicy('shop', 'recommender-deny-frontend-and-cart', {
          selector: { matchLabels: { app: 'recommender' } },
          action: 'DENY',
          rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend', 'cluster.local/ns/shop/sa/cart'] } }] }],
        });
        const r: ClusterResources = {
          ...withMeshOf(withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_DENY_FRONTEND, recommenderDenyFrontendAndCart), 'cart', 'sidecar'),
          readErrors: [{ kind: 'endpointslices', reason: 'forbidden' }],
        };

        expect({ refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual({ refused: [cart], waysDisagree: [frontend] });
      });

      // With no Gateway API no waypoint exists, but an EndpointSlice netatlas may not read may still list recommender's
      // address and send frontend's call there in plain text, with no identity for the DENY to name.
      it.each<[string, ClusterResources, { refused: string[]; waysDisagree: string[] }]>([
        [
          "no Gateway API, EndpointSlices refused: frontend's refusal at the pod is not certain",
          { ...noApiDeny, readErrors: [{ kind: 'endpointslices', reason: 'forbidden' }] },
          { refused: [], waysDisagree: [frontend] },
        ],
        ['no Gateway API, EndpointSlices read: frontend is refused', noApiDeny, { refused: [frontend], waysDisagree: [] }],
      ])('into recommender: %s', (_name, r, expected) => {
        expect({ refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
      });

      /** noApiDeny with recommender's pod at 10.244.1.7, and an EndpointSlice of legacy, of shop, listing that address and naming no pod. */
      const noApiAtAddress = withEndpointSlices(withPodIps(noApiDeny, 'recommender-8f6b5d4c7-z5p9k', ['10.244.1.7']), endpointSlice('shop', 'legacy-1', 'legacy', [], ['10.244.1.7']));

      // While Services are refused, netatlas cannot tell whether legacy exists or has a cluster IP, so the endpoint at
      // recommender's address may take frontend's call in plain text. With the Services read, there is no Service
      // legacy, and its slice changes nothing.
      it.each<[string, ClusterResources, { refused: string[]; waysDisagree: string[] }]>([
        [
          "no Gateway API, Services refused, an EndpointSlice address that is recommender's address with no pod named: frontend is not refused for certain",
          { ...noApiAtAddress, services: [], readErrors: [{ kind: 'services', reason: 'forbidden' }] },
          { refused: [], waysDisagree: [frontend] },
        ],
        ['no Gateway API, Services read and no Service legacy: frontend is refused', noApiAtAddress, { refused: [frontend], waysDisagree: [] }],
      ])('into recommender: %s', (_name, r, expected) => {
        expect({ refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
      });

      // An edge is drawn only for a grant a policy gives or may refuse, so each way here has a deciding policy. Through
      // shop/waypoint the DENY refuses frontend, and the pod sees the waypoint's identity, which recommender-frontend
      // does not admit; straight through legacy the pod sees frontend's, which it admits. Every other caller is refused
      // at the pod by recommender-frontend.
      it("a Service of another namespace whose EndpointSlice names recommender's pod, with no waypoint: the edge from frontend goes straight to its pods", () => {
        const r = withPolicies(legacyReaches(paymentsLegacy, 'payments'), RECOMMENDER_FRONTEND);

        expect(throughRows(r, recommender)).toStrictEqual([[frontend, recommender, 'any request', 'recommender-frontend', '', '', 'straight to its pods']]);
      });

      // waypoint-b admits frontend alone, so other callers are refused there and pass shop/waypoint, where nothing
      // decides and no edge is drawn. The way through waypoint-b is the only one through it, so its note names the
      // Service, with its namespace. The policy is in payments, because a targetRef names an object of the policy's own
      // namespace.
      it("a Service of another namespace whose EndpointSlice names recommender's pod, on a waypoint there that admits frontend: the edge goes through that waypoint to that Service", () => {
        const waypointBFrontend = authorizationPolicy('payments', 'waypoint-b-frontend', {
          targetRefs: [{ group: 'gateway.networking.k8s.io', kind: 'Gateway', name: 'waypoint-b' }],
          rules: [FRONTEND_ONLY],
        });
        const r = legacyReaches(
          withPolicies(
            withGateways(withServices(WAYPOINT_FOR_ALL, legacyOf('payments', { 'istio.io/use-waypoint': 'waypoint-b' })), gatewayObject('payments', 'waypoint-b')),
            WAYPOINT_DENY_FRONTEND,
            waypointBFrontend,
          ),
          'payments',
        );

        expect(throughRows(r, recommender)).toStrictEqual([[frontend, recommender, 'any request', 'waypoint-b-frontend', '', '', 'through waypoint payments / waypoint-b, to Service payments / legacy']]);
      });

      /** `r` with recommender's two pods alike in their labels, so one class of pods. */
      const twoAlike = (r: ClusterResources): ClusterResources =>
        recommenderAs(r, ['recommender-8f6b5d4c7-z5p9k', { slot: 'a' }], ['recommender-8f6b5d4c7-c4n7r', { slot: 'a' }]);

      // Pods alike in their labels are judged as one class, and its ways are those of any of its pods: a slice that
      // names one of them gives the class its way.
      it.each<[string, ClusterResources, { refused: string[]; waysDisagree: string[] }]>([
        [
          'two pods of one class, an EndpointSlice of a Service of another namespace names the second: frontend is not refused for certain',
          withEndpointSlices(twoAlike(paymentsLegacy), endpointSlice('payments', 'legacy-1', 'legacy', [['shop', 'recommender-8f6b5d4c7-c4n7r']])),
          { refused: [], waysDisagree: [frontend] },
        ],
        ['two pods of one class, no EndpointSlice: frontend is refused', twoAlike(paymentsLegacy), { refused: [frontend], waysDisagree: [] }],
        [
          "two pods of one class, an EndpointSlice address that is the second pod's, with no pod named: frontend is not refused for certain",
          withEndpointSlices(withPodIps(twoAlike(paymentsLegacy), 'recommender-8f6b5d4c7-c4n7r', ['10.244.1.7']), endpointSlice('payments', 'legacy-1', 'legacy', [], ['10.244.1.7'])),
          { refused: [], waysDisagree: [frontend] },
        ],
      ])('into recommender: %s', (_name, r, expected) => {
        expect({ refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
      });

      // A headless Service has no address in ambient, so a call to it goes to the pod's address and passes the pod's
      // own waypoint, whose DENY refuses frontend.
      it("a headless Service of another namespace whose EndpointSlice names recommender's pod: frontend is refused", () => {
        const r = legacyReaches(withPolicies(withServices(WAYPOINT_FOR_ALL, service('payments', 'legacy', {}, {}, true)), WAYPOINT_DENY_FRONTEND), 'payments');

        expect(deniedInto(r, recommender)).toStrictEqual([frontend]);
      });
    });
  });

  // Where netatlas cannot tell which waypoint decides the calls into recommender, a call may still pass a waypoint, and
  // the pods then see the waypoint's identity, not the caller's ("Waypoint proxies do not impersonate the identity of
  // the source workload", https://istio.io/latest/docs/ambient/usage/l4-policy/), which recommender-deny-frontend, a
  // selector DENY, does not name. A call to a Service passes the Service's waypoint (src/proxy/outbound.rs:731-777 at
  // ztunnel 1.32.0), one of the two where the Service names a canary, the first one while the canary takes no share of
  // the calls (pilot/pkg/serviceregistry/ambient/waypoints.go:340-363 at 1.32.0), and a call to a pod passes the pod's
  // own (src/proxy/outbound.rs:862-890). So the DENY refuses frontend for certain only where netatlas can tell that no
  // waypoint takes the call. Each cluster where netatlas cannot tell is paired with the same cluster where it can.
  describe('a waypoint netatlas cannot tell, beside the same waypoint told', () => {
    /** WAYPOINT_SHOP, whose waypoint takes the calls to the Services of shop, with recommender-deny-frontend at recommender's pods. */
    const denyAtPods = withPolicies(WAYPOINT_SHOP, RECOMMENDER_DENY_FRONTEND);
    /** denyAtPods with a second waypoint, shop/waypoint-c. */
    const besideWaypointC = withGateways(denyAtPods, gatewayObject('shop', 'waypoint-c'));
    /** WAYPOINT_FOR_ALL, whose waypoint takes the calls to recommender's pods too, with recommender-deny-frontend. */
    const allThroughDenyAtPods = withPolicies(WAYPOINT_FOR_ALL, RECOMMENDER_DENY_FRONTEND);

    it.each<[string, ClusterResources, { refused: string[]; waysDisagree: string[] }]>([
      // A call to recommender's Service passes the waypoint, where nothing refuses frontend; straight to the pods, the
      // DENY refuses it.
      ["recommender's Service on the waypoint its namespace names, beside a second waypoint: frontend is not refused for certain", besideWaypointC, FRONTEND_NOT_CERTAIN],
      [
        "recommender's Service on the waypoint its namespace names, with the second waypoint as its canary: frontend is not refused for certain",
        withServices(besideWaypointC, service('shop', 'recommender', { app: 'recommender' }, { 'istio.io/use-waypoint-canary': 'waypoint-c' })),
        FRONTEND_NOT_CERTAIN,
      ],
      ["recommender's Service on the waypoint its namespace names, the role reading Gateways and Services: frontend is not refused for certain", denyAtPods, FRONTEND_NOT_CERTAIN],
      ["recommender's Service on the waypoint its namespace names, the role refusing Gateways: frontend is not refused for certain", refusing(denyAtPods, 'gateways'), FRONTEND_NOT_CERTAIN],
      ["recommender's Service on the waypoint its namespace names, the role refusing Services: frontend is not refused for certain", refusing(denyAtPods, 'services'), FRONTEND_NOT_CERTAIN],
      // Every call into recommender passes the waypoint, where nothing refuses frontend, so its ways agree.
      ["recommender's Service and pods on a waypoint for all traffic, the role reading Gateways: frontend is let in every way", allThroughDenyAtPods, { refused: [], waysDisagree: [] }],
      [
        "recommender's Service and pods on a waypoint for all traffic, the role refusing Gateways, so neither waypoint is told: frontend is not refused for certain",
        refusing(allThroughDenyAtPods, 'gateways'),
        FRONTEND_NOT_CERTAIN,
      ],
    ])('into recommender: %s', (_name, r, expected) => {
      expect({ refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
    });
  });

  // ztunnel looks a called address up among the addresses of Services and ServiceEntries, CIDRs included, before the
  // workloads (src/state.rs:327-335 and src/state/service.rs:487-530 at ztunnel 1.32.0), and Istio gives it an entry's
  // CIDR with its prefix (pilot/pkg/serviceregistry/ambient/helpers.go:95-107 at 1.32.0). A call to recommender's pod
  // at an address an entry with resolution NONE covers then finds no upstream, and goes on in plain text before the
  // pod's waypoint is looked for (src/proxy/outbound.rs:782-813); an entry's endpoint at the pod's address is a
  // workload with no HBONE, reached in plain text too (pilot/pkg/serviceregistry/ambient/workloads.go:884-990). The pod
  // judges such a call with no identity (src/proxy/inbound_passthrough.rs:156), which netatlas does not judge, so the
  // waypoint's refusal of frontend is not certain. An entry whose addresses cover no pod's changes nothing.
  describe("a ServiceEntry whose addresses cover a pod's address", () => {
    /** WAYPOINT_FOR_ALL with the DENY of frontend at shop/waypoint, and recommender's pod at 10.244.1.7. */
    const atAddress = withPodIps(withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_DENY_FRONTEND), 'recommender-8f6b5d4c7-z5p9k', ['10.244.1.7']);
    /** The ServiceEntry shop/internal, for internal.example on port 8080, selecting no pod, with `spec` over that. */
    const internal = (spec: Partial<ServiceEntrySpec>): ServiceEntryObject => serviceEntry('shop', 'internal', { hosts: ['internal.example'], ports: [{ number: 8080, name: 'http' }], ...spec });
    /** atAddress with the ServiceEntry internal. */
    const withInternal = (spec: Partial<ServiceEntrySpec>): ClusterResources => withServiceEntries(atAddress, internal(spec));

    it.each<[string, ClusterResources, { refused: string[]; waysDisagree: string[] }]>([
      ["resolution NONE, a CIDR that covers recommender's address: frontend is not refused for certain", withInternal({ resolution: 'NONE', addresses: ['10.244.0.0/16'] }), FRONTEND_NOT_CERTAIN],
      ["resolution NONE, a CIDR that covers no pod's address: frontend is refused", withInternal({ resolution: 'NONE', addresses: ['10.245.0.0/16'] }), { refused: [frontend], waysDisagree: [] }],
      ["resolution NONE, recommender's address: frontend is not refused for certain", withInternal({ resolution: 'NONE', addresses: ['10.244.1.7'] }), FRONTEND_NOT_CERTAIN],
      ["resolution STATIC, an endpoint at recommender's address: frontend is not refused for certain", withInternal({ resolution: 'STATIC', endpoints: [{ address: '10.244.1.7' }] }), FRONTEND_NOT_CERTAIN],
      ["the role refusing ServiceEntries, so any entry may cover recommender's address: frontend is not refused for certain", refusing(atAddress, 'serviceentries'), FRONTEND_NOT_CERTAIN],
    ])('into recommender: %s', (_name, r, expected) => {
      expect({ refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
    });

    // netatlas counts the way by such an entry for every caller, whatever its mode, an ingress gateway with a proxy
    // too, as it has not traced how a sidecar sends a call to an address an entry covers. recommender-frontend at the
    // pods refuses every caller but frontend; gateway, an ingress gateway, and cart run with a sidecar here, so each
    // calls recommender's pods straight and is refused there for certain, unless an entry covers recommender's address.
    it.each<[string, string, { gateway: string; cart: string }]>([
      ["recommender's address", '10.244.0.0/16', { gateway: 'cannot tell', cart: 'cannot tell' }],
      ["no pod's address", '10.245.0.0/16', { gateway: 'refused for certain', cart: 'refused for certain' }],
    ])('into recommender, from an ingress gateway with a proxy and from cart with a sidecar, where a ServiceEntry with resolution NONE covers %s', (_name, cidr, expected) => {
      const r = withServiceEntries(
        withSidecar(withSidecar(withPodIps(withPolicies(WAYPOINT_FOR_ALL, RECOMMENDER_FRONTEND), 'recommender-8f6b5d4c7-z5p9k', ['10.244.1.7']), 'gateway', 'shop-ingress'), 'cart'),
        internal({ resolution: 'NONE', addresses: [cidr] }),
      );
      // A pair into recommender is refused for certain, or its ways disagree so netatlas cannot tell, or it is let in.
      const verdictOf = (from: string) => (deniedInto(r, recommender).includes(from) ? 'refused for certain' : disagreeInto(r, recommender).includes(from) ? 'cannot tell' : 'let in');

      expect({ gateway: verdictOf(gateway), cart: verdictOf(cart) }).toStrictEqual(expected);
    });

    // With no Gateway API no waypoint exists, and a way by an entry is still one netatlas cannot judge, as is any entry
    // it may not read. recommender-deny-frontend, a selector DENY at the pods, refuses frontend on its way straight.
    describe('in a cluster that serves no Gateway API', () => {
      /** noApiDeny with recommender's pod at 10.244.1.7. */
      const noApi = withPodIps(noApiDeny, 'recommender-8f6b5d4c7-z5p9k', ['10.244.1.7']);

      it.each<[string, ClusterResources, { refused: string[]; waysDisagree: string[] }]>([
        [
          "a ServiceEntry with resolution NONE whose CIDR covers recommender's address: frontend is not refused for certain",
          withServiceEntries(noApi, internal({ resolution: 'NONE', addresses: ['10.244.0.0/16'] })),
          FRONTEND_NOT_CERTAIN,
        ],
        [
          "a ServiceEntry with resolution NONE whose CIDR covers no pod's address: frontend is refused",
          withServiceEntries(noApi, internal({ resolution: 'NONE', addresses: ['10.245.0.0/16'] })),
          { refused: [frontend], waysDisagree: [] },
        ],
        ["the role refusing ServiceEntries, so any entry may cover recommender's address: frontend is not refused for certain", refusing(noApi, 'serviceentries'), FRONTEND_NOT_CERTAIN],
      ])('into recommender: %s', (_name, r, expected) => {
        expect({ refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
      });
    });
  });

  // A ServiceEntry whose workloadSelector selects pods of its own namespace sends the calls to its host to them, through
  // the waypoint its labels or its namespace's name, or straight where it uses none, as a Service that selects them does
  // (pilot/pkg/serviceregistry/ambient/workloads.go:694-702 and services.go:459-528 at 1.32.0). With resolution NONE
  // ztunnel sends a call to it on to the address called, not to the pods (services.go:568-570), and an empty
  // workloadSelector, which the API admits with a warning (pkg/config/validation/validation.go:3024-3033), selects
  // nothing (workloads.go:695, pkg/kube/krt/filter.go:145-153), so neither is a way in. Each case that turns a refusal
  // into none is paired with the same input without what adds the way.
  describe('the ways in by a ServiceEntry that selects its pods', () => {
    const noWaypoint = { 'istio.io/use-waypoint': 'none' };
    /** WAYPOINT_FOR_ALL with the DENY of frontend at shop/waypoint, and these ServiceEntries. */
    const withEntries = (...entries: readonly ServiceEntryObject[]): ClusterResources => withServiceEntries(withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_DENY_FRONTEND), ...entries);
    /** WAYPOINT_FOR_ALL as the reader gives it when the role may not list ServiceEntries. */
    const entriesRefused: ClusterResources = { ...WAYPOINT_FOR_ALL, readErrors: [{ kind: 'serviceentries', reason: 'forbidden' }] };

    // Every way in passes the waypoint, whose DENY refuses frontend, except a call to legacy-vm where it uses none.
    it.each<[string, ClusterResources, string[]]>([
      ['no ServiceEntry: frontend is refused', withEntries(), [frontend]],
      ["a ServiceEntry that selects recommender's pods and uses no waypoint is a way past a DENY at the waypoint", withEntries(legacyVm({}, noWaypoint)), []],
      ['with resolution NONE, the entry is no way in: frontend is refused', withEntries(legacyVm({ resolution: 'NONE' }, noWaypoint)), [frontend]],
      ['with an empty workloadSelector, the entry is no way in: frontend is refused', withEntries(legacyVm({ workloadSelector: {} }, noWaypoint)), [frontend]],
    ])('into recommender: %s', (_name, r, denied) => {
      expect(deniedInto(r, recommender)).toStrictEqual(denied);
    });

    // An edge is drawn only for a grant a policy gives or may refuse, so recommender-frontend decides the way straight:
    // it admits frontend at the pods, which see frontend's identity on a call to legacy-vm. Through the waypoint the DENY
    // refuses frontend, and every other caller is refused at the pods.
    it("a ServiceEntry that selects recommender's pods and uses no waypoint: the edge from frontend goes straight to its pods", () => {
      const r = withPolicies(withEntries(legacyVm({}, noWaypoint)), RECOMMENDER_FRONTEND);

      expect(throughRows(r, recommender)).toStrictEqual([[frontend, recommender, 'any request', 'recommender-frontend', '', '', 'straight to its pods']]);
    });

    // A policy attached to a ServiceEntry applies at the entry's waypoint to the calls to it
    // (pilot/pkg/model/policyattachment.go:175-184 at 1.32.0), beside the policies attached to the waypoint's Gateway
    // (204-207): the waypoint builds the filters for the calls to legacy-vm from every policy attached for it
    // (pilot/pkg/networking/core/listener_waypoint.go:913-918, pilot/pkg/model/authorization.go:141-189), a DENY filter
    // before one ALLOW filter that holds the rules of every ALLOW policy
    // (pilot/pkg/security/authz/builder/builder.go:200-209 and 284-380). A DENY that matches refuses the call, and
    // otherwise an ALLOW policy that matches lets it in
    // ("Authorization Policy", https://istio.io/latest/docs/reference/config/security/authorization-policy/).
    // netatlas does not evaluate a policy attached to a ServiceEntry, so it cannot judge the way through the waypoint to
    // legacy-vm, and a call Kubescape saw from a caller every other way refuses is not judged:
    // - beside waypoint-api, an ALLOW at the Gateway that does not admit frontend, legacy-vm-frontend lets frontend in
    //   on that way, so the pair is not refused for certain. cart and postgres, which neither admits, are refused by the
    //   mesh, and netatlas, which cannot tell, says no more of them than of frontend.
    // - beside waypoint-deny-frontend, a DENY at the Gateway, the mesh refuses frontend on that way too, whatever
    //   legacy-vm-frontend admits; netatlas, which does not evaluate legacy-vm-frontend, says less than it could.
    // Where ServiceEntries may not be read, any entry may select recommender's pods and send calls to them straight or
    // through a waypoint netatlas cannot judge, so the DENY's refusal of frontend is not certain either.
    it.each<[string, ClusterResources, { refused: string[]; waysDisagree: string[] }]>([
      ['a ServiceEntry on the waypoint, with no policy attached to it: frontend is refused', withEntries(legacyVm()), { refused: [frontend], waysDisagree: [] }],
      [
        'a policy attached to the ServiceEntry beside a DENY of frontend at the waypoint: the mesh refuses frontend, and netatlas, which does not evaluate that policy, does not say so for certain',
        withPolicies(withEntries(legacyVm()), LEGACY_VM_FRONTEND),
        { refused: [], waysDisagree: [frontend] },
      ],
      // The pairing: the entry's way passes waypoint-api alone, which refuses cart, frontend and postgres as the other ways do.
      [
        'a ServiceEntry on the waypoint, whose Gateway ALLOW does not admit frontend, with no policy attached to the entry: frontend is refused',
        withServiceEntries(withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_API), legacyVm()),
        { refused: [postgres, cart, frontend], waysDisagree: [] },
      ],
      [
        "a policy attached to the ServiceEntry that admits frontend, beside a Gateway ALLOW that does not: the waypoint's ALLOW policies count together, so frontend is not refused for certain",
        withPolicies(withServiceEntries(withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_API), legacyVm()), LEGACY_VM_FRONTEND),
        { refused: [], waysDisagree: [postgres, cart, frontend] },
      ],
      ['ServiceEntries read, and none: frontend is refused', withEntries(), { refused: [frontend], waysDisagree: [] }],
      ["ServiceEntries refused: an ambient caller's refusal is not certain", withPolicies(entriesRefused, WAYPOINT_DENY_FRONTEND), { refused: [], waysDisagree: [frontend] }],
    ])('into recommender: %s', (_name, r, expected) => {
      expect({ refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
    });

    // legacy-vm names payments/waypoint-b, a waypoint of another namespace that admits it, where no policy applies, and
    // with no serviceEntryVisibility Istio takes it (pilot/pkg/serviceregistry/ambient/waypoints.go:182-193 at 1.32.0).
    // A call to legacy-vm passes waypoint-b and reaches recommender's pods carrying waypoint-b's identity, not
    // frontend's ("Waypoint proxies do not impersonate the identity of the source workload",
    // https://istio.io/latest/docs/ambient/usage/l4-policy/), so recommender-deny-frontend, a selector DENY that names
    // frontend, does not refuse it. Read as if the call came straight, that DENY would refuse frontend, and frontend would
    // show as refused although the mesh lets it in. waypoint-b runs a pod netatlas sees, so its identity is known.
    describe('a ServiceEntry on a waypoint of another namespace, beside a selector DENY of frontend at the pods', () => {
      /** waypoint-deny-frontend at shop/waypoint, recommender-deny-frontend at the pods, and waypoint-b's pod. */
      const closed: ClusterResources = withPolicies(
        { ...WAYPOINT_FOR_ALL, pods: [...WAYPOINT_FOR_ALL.pods, ...waypointPodsOf('payments', 'waypoint-b', ['waypoint-b-7f6d5c9b8-k3p8r'])] },
        WAYPOINT_DENY_FRONTEND,
        RECOMMENDER_DENY_FRONTEND,
      );
      const onWaypointB = legacyVmOnPaymentsWaypoint(closed, { state: 'found', outbound: 'unset' });

      it.each<[string, ClusterResources, { refused: string[]; waysDisagree: string[] }]>([
        // The pairing: the same cluster with no ServiceEntry, where every way in passes shop/waypoint, which refuses frontend.
        ['no ServiceEntry: frontend is refused', { ...onWaypointB, serviceEntries: [] }, { refused: [frontend], waysDisagree: [] }],
        ['legacy-vm on waypoint-b: frontend is not refused, as the way through waypoint-b lets it in', onWaypointB, { refused: [], waysDisagree: [frontend] }],
      ])('into recommender: %s', (_name, r, expected) => {
        expect({ refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
      });
    });

    // recommender-deny-frontend-at-service refuses frontend on the way through the waypoint to recommender's Service. A
    // policy attached to a Service applies only to the calls to it (pilot/pkg/model/policyattachment.go:164-173 at
    // 1.32.0), so not to a call to legacy-vm, and a call to a pod is judged with it and without it, which depends on
    // the request. No policy is attached to the waypoint's Gateway, so nothing at the waypoint
    // decides the way to legacy-vm; an edge is drawn only for a grant a policy gives or may refuse, so require-waypoint,
    // the selector policy Istio advises, decides the second step of every call through the waypoint. frontend's three
    // ways then give three answers, and its way to legacy-vm has an edge of its own, which names the entry. The other
    // callers in ambient mode take the three ways alike, as one edge.
    it('the edge through the waypoint to the entry names it', () => {
      const recommenderDenyFrontendAtService = authorizationPolicy('shop', 'recommender-deny-frontend-at-service', {
        targetRefs: [{ group: '', kind: 'Service', name: 'recommender' }],
        action: 'DENY',
        rules: [FRONTEND_ONLY],
      });
      const r = withPolicies(withServiceEntries(WAYPOINT_FOR_ALL, legacyVm()), recommenderDenyFrontendAtService, REQUIRE_WAYPOINT);

      expect(throughRows(r, recommender)).toStrictEqual([
        [api, recommender, 'any request', 'require-waypoint', '', '', 'through waypoint shop / waypoint'],
        [postgres, recommender, 'any request', 'require-waypoint', '', '', 'through waypoint shop / waypoint'],
        [cart, recommender, 'any request', 'require-waypoint', '', '', 'through waypoint shop / waypoint'],
        [frontend, recommender, 'any request', 'require-waypoint', '', '', 'through waypoint shop / waypoint, to ServiceEntry legacy-vm'],
        [frontend, recommender, 'any request', 'require-waypoint', DEPENDS, '', 'through waypoint shop / waypoint, to its pods'],
        [waypointId, recommender, 'any request', 'require-waypoint', '', '', ''],
      ]);
    });
  });

  // The waypoint takes all traffic, so a caller in ambient mode reaches recommender's pods through it alone: addressed to
  // the Service, where waypoint-frontend and recommender-for-cart both apply, or to a pod, where waypoint-frontend applies
  // and Istio's documentation does not say whether recommender-for-cart does. That way is judged with and without it:
  // refused only where both refuse, allowed only where both allow, and otherwise depending on the request.
  describe('a call addressed to its pods, where a policy at its Service may or may not apply', () => {
    const recommenderForCart = authorizationPolicy('shop', 'recommender-for-cart', {
      targetRefs: [{ group: '', kind: 'Service', name: 'recommender' }],
      rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/cart'] } }] }],
    });
    const withBoth = withPolicies(allTraffic, recommenderForCart);
    it.each<[string, string, string[][], boolean]>([
      // waypoint-frontend lets frontend in whichever way, so its two ways agree and are one line.
      ['both let frontend in: allowed', frontend, [[frontend, recommender, 'any request', 'waypoint-frontend', '', '', 'through waypoint shop / waypoint']], false],
      // Only recommender-for-cart lets cart in: addressed to the Service it gets in, addressed to a pod it depends on the request.
      [
        'one lets cart in and the other refuses it: depends on the request',
        cart,
        [
          [cart, recommender, 'any request', 'recommender-for-cart', '', '', THROUGH_SERVICE],
          [cart, recommender, 'any request', 'recommender-for-cart', DEPENDS, '', 'through waypoint shop / waypoint, to its pods'],
        ],
        false,
      ],
      ['neither lets api in: refused', api, [], true],
    ])('%s', (_name, caller, edges, refused) => {
      expect([throughRows(withBoth, recommender).filter(([from]) => from === caller), deniedInto(withBoth, recommender).includes(caller)]).toStrictEqual([edges, refused]);
    });

    // Where both readings let the caller in for any request, for certain, it is allowed whichever Istio applies, though by
    // different policies: the line names the policies of both, and depending on the request would be false. Where one of
    // them lets it in only for some requests, or only depending on the request, it depends on the request. Each row gives
    // every line into recommender, the callers refused, and the callers whose ways in give different answers.
    const waypointFrontendWithHeader = authorizationPolicy('shop', 'waypoint-frontend-with-header', {
      targetRefs: [{ group: 'gateway.networking.k8s.io', kind: 'Gateway', name: 'waypoint' }],
      rules: [{ ...FRONTEND_ONLY, when: [{ key: 'request.headers[x-team]', values: ['shop'] }] }],
    });
    const waypointFrontendGet = authorizationPolicy('shop', 'waypoint-frontend-get', { targetRefs: [{ group: 'gateway.networking.k8s.io', kind: 'Gateway', name: 'waypoint' }], rules: [getRecommend] });
    it.each<[string, ClusterResources, { lines: string[][]; refused: string[]; waysDisagree: string[] }]>([
      // Without recommender-at-service waypoint-frontend lets frontend in for any request, and with it both policies do.
      // The way to the pods then gives the answer of the way to the Service, so the two agree and are one line.
      [
        'both let frontend in for any request, by different policies: allowed, by both',
        withPolicies(allTraffic, RECOMMENDER_AT_SERVICE),
        { lines: [[frontend, recommender, 'any request', 'recommender-at-service,waypoint-frontend', '', '', 'through waypoint shop / waypoint']], refused: [api, postgres, cart], waysDisagree: [] },
      ],
      // Nothing is attached to the waypoint's Gateway, so without recommender-get-at-service every request gets in, and with
      // it GET /recommend alone. The callers it does not name are let in one way and refused the other, so they depend too.
      [
        'both let frontend in, one of them only for GET /recommend: depends on the request',
        withPolicies(WAYPOINT_FOR_ALL, recommenderGetAtService),
        {
          lines: [
            [frontend, recommender, 'GET /recommend', 'recommender-get-at-service', '', '', THROUGH_SERVICE],
            [frontend, recommender, 'GET /recommend', 'recommender-get-at-service', DEPENDS, '', 'through waypoint shop / waypoint, to its pods'],
          ],
          refused: [],
          waysDisagree: [api, postgres, cart, frontend],
        },
      ],
      // waypoint-frontend-with-header lets frontend in for any request only where a header holds, which netatlas cannot
      // see: without recommender-at-service frontend gets in depending on the request, so the call to a pod does too. To
      // the Service, recommender-at-service lets it in for any request whatever the header.
      [
        'both let frontend in for any request, one of them only depending on the request: depends on the request',
        withPolicies(WAYPOINT_FOR_ALL, waypointFrontendWithHeader, RECOMMENDER_AT_SERVICE),
        {
          lines: [
            [frontend, recommender, 'any request', 'recommender-at-service,waypoint-frontend-with-header', '', '', THROUGH_SERVICE],
            [frontend, recommender, 'any request', 'recommender-at-service,waypoint-frontend-with-header', DEPENDS, '', 'through waypoint shop / waypoint, to its pods'],
          ],
          refused: [api, postgres, cart],
          waysDisagree: [frontend],
        },
      ],
      // The other way round from GET /recommend above: without recommender-at-service, waypoint-frontend-get lets frontend
      // in for GET /recommend alone, and with it for any request. The call to a pod depends on the request, so its ways
      // differ from those to the Service and stay apart.
      [
        'both let frontend in, the one without the policy at its Service only for GET /recommend: depends on the request',
        withPolicies(WAYPOINT_FOR_ALL, waypointFrontendGet, RECOMMENDER_AT_SERVICE),
        {
          lines: [
            [frontend, recommender, 'GET /recommend', 'waypoint-frontend-get', '', '', THROUGH_SERVICE],
            [frontend, recommender, 'GET /recommend', 'waypoint-frontend-get', DEPENDS, '', 'through waypoint shop / waypoint, to its pods'],
            [frontend, recommender, 'any request', 'recommender-at-service', '', '', THROUGH_SERVICE],
            [frontend, recommender, 'any request', 'recommender-at-service', DEPENDS, '', 'through waypoint shop / waypoint, to its pods'],
          ],
          refused: [api, postgres, cart],
          waysDisagree: [frontend],
        },
      ],
      // The cluster lists recommender-at-service before waypoint-frontend: the answer is that of the row above where it
      // lists them the other way round.
      [
        'both let frontend in for any request, the policy at its Service listed first: allowed, by both',
        withPolicies(WAYPOINT_FOR_ALL, RECOMMENDER_AT_SERVICE, WAYPOINT_FRONTEND),
        { lines: [[frontend, recommender, 'any request', 'recommender-at-service,waypoint-frontend', '', '', 'through waypoint shop / waypoint']], refused: [api, postgres, cart], waysDisagree: [] },
      ],
    ])('%s', (_name, r, expected) => {
      expect({ lines: throughRows(r, recommender), refused: deniedInto(r, recommender), waysDisagree: disagreeInto(r, recommender) }).toStrictEqual(expected);
    });
  });

  // An ingress gateway with a proxy skips the waypoint, unless the Service it calls is labelled
  // istio.io/ingress-use-waypoint and istiod sends ingress calls through waypoints, a setting netatlas does not read
  // ("Ingress gateways and waypoints", https://istio.io/latest/docs/ambient/usage/waypoint/). So with the label its pair
  // with recommender is not refused, though require-waypoint refuses its calls straight to the pods; without it, the
  // gateway only calls straight, and is refused like coredns, a caller outside the mesh.
  it.each<[string, ClusterResources, string[]]>([
    ['the Service is labelled, so the gateway may pass the waypoint', withPolicies(ingressThrough({ 'istio.io/ingress-use-waypoint': 'true' }), REQUIRE_WAYPOINT), [coredns]],
    ['the Service is not labelled, so the gateway calls straight to the pods', withPolicies(ingressThrough({}), REQUIRE_WAYPOINT), [gateway, coredns]],
  ])('an ingress gateway into recommender: %s', (_name, r, expected) => {
    expect(deniedInto(r, recommender)).toStrictEqual(expected);
  });

  // Istio ignores a selector policy on a waypoint's pods ("selector policies will be ignored", AuthorizationPolicy
  // reference, https://istio.io/latest/docs/reference/config/security/authorization-policy/). A policy of shop with no
  // selector and no rule admits nobody: it refuses every call to recommender, straight to its pods and, seeing the
  // waypoint's identity, through the waypoint, and none of the waypoint's callers.
  // A workload refuses the waypoint only where its own policies refuse the waypoint's identity at every pod the waypoint
  // reaches: only then is every call through the waypoint refused at the pods. recommender's second pod, its canary,
  // carries track: canary; recommender-canary-frontend selects that pod alone, and admits frontend alone. cart refuses
  // the waypoint in both rows: its policy cart-callers names a method and a path, which ztunnel drops, so it admits no
  // identity at cart's pods.
  describe('the workloads whose own policies refuse the waypoint', () => {
    const tracks: ClusterResources = {
      ...WAYPOINT_SHOP,
      pods: WAYPOINT_SHOP.pods.flatMap((p) =>
        p.workload.name === 'recommender' ? [{ ...p, labels: { ...p.labels, track: 'stable' } }, { ...p, name: 'recommender-8f6b5d4c7-c4n7r', labels: { ...p.labels, track: 'canary' } }] : [p],
      ),
    };
    const canaryFrontend = authorizationPolicy('shop', 'recommender-canary-frontend', { selector: { matchLabels: { app: 'recommender', track: 'canary' } }, rules: [FRONTEND_ONLY] });
    it.each<[string, ClusterResources, [string, string[]][]]>([
      [
        'every pod refuses it: recommender-frontend selects both',
        withPolicies(tracks, RECOMMENDER_FRONTEND),
        [
          [cart, ['shop/waypoint']],
          [recommender, ['shop/waypoint']],
        ],
      ],
      // The stable pod lets the waypoint in, so not every call through the waypoint is refused.
      ['one pod of two refuses it: recommender-canary-frontend selects the canary alone', withPolicies(tracks, canaryFrontend), [[cart, ['shop/waypoint']]]],
    ])('%s', (_name, r, expected) => {
      expect([...evaluateAuthorizationPolicies(r).refusesWaypoint]).toStrictEqual(expected);
    });
  });

  it('a policy of the namespace with no selector leaves the waypoint as it was', () => {
    const r = withPolicies(WAYPOINT_SHOP, authorizationPolicy('shop', 'shop-allow-nothing', {}));
    expect({ waypoint: deniedInto(r, waypointId), recommender: [throughRows(r, recommender), deniedInto(r, recommender)] }).toStrictEqual({
      waypoint: [],
      recommender: [[], [gateway, coredns, api, postgres, cart, frontend, waypointId]],
    });
  });
});
