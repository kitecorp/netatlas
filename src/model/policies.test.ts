import { describe, expect, it } from 'vitest';
import { ccnp, CILIUM, cnp, withCilium, withoutCiliumAgent, withSettings } from './fixtures/cilium';
import { DEV, PROD } from './fixtures/clusters';
import { withStatus } from './fixtures/findings';
import { dataOf, RECOMMENDER_IN_FROM_CLIENT, RECORDS, replacing, TRAFFIC_RECORDS, trafficResources, withAppContainers, withoutPods, withPods } from './fixtures/observed';
import {
  app,
  authorizationPolicy,
  deployment,
  gateway,
  networkPolicy,
  RECOMMENDER_AT_SERVICE,
  recommenderAs,
  service,
  SHOP,
  WAYPOINT_FOR_ALL,
  WAYPOINT_FRONTEND,
  WAYPOINT_SHOP,
  withGateways,
  withPolicies,
  withServices,
} from './fixtures/shop';
import { coverage, matchingNames, missingPolicyText, morePodsWords, notCoveredSummary, pickerLabel, podsShown, policiesMayMiss, policiesSentence, policyHref, policyRows, suggestedRows, suggestionsMayMiss } from './policies';
import type { ConnectionsSnapshot } from './connections-status';
import type { CiliumEgressRule, CiliumPolicyObject, CiliumRule, ClusterResources, ClusterSnapshot, NetworkPolicyObject, PolicyRef, WatchedKind } from './types';

const np = (namespace: string, name: string): PolicyRef => ({ kind: 'NetworkPolicy', namespace, name });
const ap = (namespace: string, name: string): PolicyRef => ({ kind: 'AuthorizationPolicy', namespace, name });

const cartAllow = SHOP.networkPolicies.find((p) => p.metadata.name === 'cart-allow') as NetworkPolicyObject;
const CART_PODS = ['cart-6d5f7c9b8-4xkqz', 'cart-6d5f7c9b8-9wjm2', 'cart-6d5f7c9b8-tn7hc'];
const withShop = (r: ClusterResources): ClusterSnapshot => ({ ...PROD, resources: r });

it('lists the policies a search for cart finds, each with its link', () => {
  expect(policyRows([PROD], { query: 'cart' })).toStrictEqual([
    {
      cluster: 'prod-eu-1',
      rows: [
        { namespace: 'shop', namespaceText: 'shop', name: 'cart-allow', kind: 'NetworkPolicy', covers: ['Deployment cart'], notes: [], href: '/policies/prod-eu-1/shop/networkpolicies/cart-allow' },
        {
          namespace: 'shop',
          namespaceText: 'shop',
          name: 'cart-callers',
          kind: 'AuthorizationPolicy',
          covers: ['Deployment cart'],
          notes: [],
          href: '/policies/prod-eu-1/shop/authorizationpolicies/cart-callers',
        },
      ],
      cannotRead: [],
      empty: 'No policy matches the search.',
    },
  ]);
});

// A kind netatlas may not read is never "no policies": the group says it cannot read it.
describe('the policy list of a cluster whose role refuses a policy kind', () => {
  const refuse = (r: ClusterResources, ...kinds: ('networkpolicies' | 'authorizationpolicies')[]): ClusterResources => ({
    ...r,
    ...(kinds.includes('networkpolicies') ? { networkPolicies: [] } : {}),
    ...(kinds.includes('authorizationpolicies') ? { authorizationPolicies: [] } : {}),
    readErrors: kinds.map((kind) => ({ kind, reason: 'forbidden' as const })),
  });
  it.each<[string, ClusterSnapshot, { rows: number; cannotRead: string[]; empty: string }]>([
    ['every kind read', PROD, { rows: 7, cannotRead: [], empty: 'This cluster has no policies.' }],
    [
      'NetworkPolicies refused, with no Istio',
      withShop({ ...refuse(SHOP, 'networkpolicies'), authorizationPolicies: 'not-installed' }),
      { rows: 0, cannotRead: ["Cannot read NetworkPolicies: netatlas's role does not allow it."], empty: '' },
    ],
    [
      'AuthorizationPolicies refused, NetworkPolicies read',
      withShop(refuse(SHOP, 'authorizationpolicies')),
      { rows: 5, cannotRead: ["Cannot read AuthorizationPolicies: netatlas's role does not allow it."], empty: 'No NetworkPolicies in this cluster.' },
    ],
    ['nothing read yet', { name: 'new-1', status: { state: 'connecting' }, synced: false }, { rows: 0, cannotRead: [], empty: 'netatlas has not read new-1 yet.' }],
  ])('refused %#: %s', (_name, c, expected) => {
    const [g] = policyRows([c], {});
    expect(g && { rows: g.rows.length, cannotRead: g.cannotRead, empty: g.empty }).toStrictEqual(expected);
  });

  it.each<[string, ClusterResources | undefined, 'NetworkPolicy' | 'AuthorizationPolicy', string]>([
    ['a policy that went away', SHOP, 'NetworkPolicy', 'This policy is no longer in the cluster.'],
    ['a NetworkPolicy of a refused kind', refuse(SHOP, 'networkpolicies'), 'NetworkPolicy', "Cannot read NetworkPolicies: netatlas's role does not allow it."],
    ['an AuthorizationPolicy of a refused kind', refuse(SHOP, 'authorizationpolicies'), 'AuthorizationPolicy', "Cannot read AuthorizationPolicies: netatlas's role does not allow it."],
    ['a cluster not read yet', undefined, 'NetworkPolicy', 'netatlas has not read prod-eu-1 yet.'],
  ])('missingPolicyText %#: %s', (_name, r, kind, expected) => {
    expect(missingPolicyText('prod-eu-1', r, kind)).toBe(expected);
  });
});

// A search leaves out the policies whose words it does not find, so a kind netatlas could not read, or a cluster it has
// not read yet, may hold policies the count does not have.
describe('policiesMayMiss', () => {
  /** SHOP as the cluster read it with the role refused these kinds. */
  const refusing = (...kinds: WatchedKind[]): ClusterSnapshot => withShop({ ...SHOP, readErrors: kinds.map((kind) => ({ kind, reason: 'forbidden' as const })) });
  const NOT_READ: ClusterSnapshot = { name: 'new-1', status: { state: 'connecting' }, synced: false };

  it.each<[string, readonly ClusterSnapshot[], string, boolean]>([
    ['every kind read', [PROD], 'cart', false],
    ['NetworkPolicies refused', [refusing('networkpolicies')], 'cart', true],
    ['AuthorizationPolicies refused', [refusing('authorizationpolicies')], 'cart', true],
    ['a cluster not read yet', [NOT_READ], '', true],
    ['a cluster not read yet beside one read in full', [PROD, NOT_READ], 'cart', true],
    // A covered workload's name is read from the pods, so they matter only to a search.
    ['pods refused, no search', [refusing('pods')], '', false],
    ['pods refused, a search', [refusing('pods')], 'cart', true],
    // The page reads no Service to list its policies.
    ['Services refused', [refusing('services')], 'cart', false],
  ])('%s', (_case, clusters, query, expected) => {
    expect(policiesMayMiss(clusters, query)).toBe(expected);
  });
});

// Istio compares a target's group and kind together, so a Gateway target with no group attaches nowhere (istio/istio
// d7bcf1d, pilot/pkg/model/policyattachment.go, matchesGroupKind).
const waypoint = authorizationPolicy('shop', 'cart-waypoint', { targetRefs: [{ kind: 'Gateway', name: 'waypoint' }], rules: [{}] });
const gatewayCallers = authorizationPolicy('ingress', 'gateway-callers', { selector: { matchLabels: { app: 'gateway' } }, rules: [{}] });
/** A policy of `namespace` aimed at one target, by targetRefs. */
const aimedAt = (namespace: string, name: string, target: { group: string; kind: string; name: string }) => authorizationPolicy(namespace, name, { targetRefs: [target], rules: [{}] });
const GATEWAY_API = 'gateway.networking.k8s.io';
/** WAYPOINT_SHOP with an ingress Gateway in shop, of Istio's class for gateways, which is no waypoint class. */
const WITH_INGRESS_GATEWAY: ClusterResources = {
  ...withGateways(WAYPOINT_SHOP, gateway('shop', 'shop-ingress', { className: 'istio', labels: {}, listeners: [{ name: 'http', port: 80, protocol: 'HTTP', from: 'Same' }] })),
  gatewayClasses: [...(typeof WAYPOINT_SHOP.gatewayClasses === 'string' ? [] : WAYPOINT_SHOP.gatewayClasses), { name: 'istio', controllerName: 'istio.io/gateway-controller', labels: {} }],
};

it.each<[string, ClusterSnapshot[], { cluster?: string; query?: string }, [string, string[]][]]>([
  ['a cluster filter keeps that cluster only', [PROD, DEV], { cluster: 'dev-eu' }, [['dev-eu', ['web-1', 'web-2', 'web-3']]]],
  ['a query matches a selector label', [PROD], { query: 'APP=POSTGRES' }, [['prod-eu-1', ['postgres-allow']]]],
  ['a query matches a namespace', [PROD, DEV], { query: 'payments' }, [['prod-eu-1', ['api-allow', 'api-callers', 'postgres-allow']], ['dev-eu', []]]],
  ['a cluster with no data yet gives no rows', [{ ...PROD, resources: undefined }], {}, [['prod-eu-1', []]]],
])('policyRows %#: %s', (_name, clusters, filter, expected) => {
  expect(policyRows(clusters, filter).map((g) => [g.cluster, g.rows.map((r) => r.name)])).toStrictEqual(expected);
});

it.each<[string, ClusterResources, string, { covers: string[]; notes: string[] }]>([
  ['a Gateway target with no group, which Istio matches nowhere', withPolicies(WAYPOINT_SHOP, waypoint), 'cart-waypoint', { covers: [], notes: ['Enforced nowhere: Istio matches a Gateway target only with group gateway.networking.k8s.io.'] }],
  ['an Istio policy on a workload outside the mesh is not enforced', withPolicies(SHOP, gatewayCallers), 'gateway-callers', { covers: ['Deployment gateway'], notes: ['Istio not enforced'] }],
  // The waypoint applies a policy aimed at a Service it serves to the calls to that Service, one aimed at the waypoint
  // to every call it receives, and the root namespace's one aimed at the class istio-waypoint at every waypoint.
  [
    'a Service target, the Service using a waypoint',
    withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE),
    'recommender-at-service',
    { covers: ['Deployment recommender'], notes: ['At waypoint shop / waypoint, for calls to Service recommender.'] },
  ],
  [
    'a Gateway target, a waypoint',
    withPolicies(WAYPOINT_SHOP, WAYPOINT_FRONTEND),
    'waypoint-frontend',
    { covers: ['Deployment cart', 'Deployment frontend', 'Deployment recommender'], notes: ['At waypoint shop / waypoint: decides calls to the Services that use it, not calls straight to their pods.'] },
  ],
  [
    'the class istio-waypoint, from the root namespace',
    withPolicies(WAYPOINT_SHOP, aimedAt('istio-system', 'mesh-waypoints', { group: GATEWAY_API, kind: 'GatewayClass', name: 'istio-waypoint' })),
    'mesh-waypoints',
    { covers: ['Deployment cart', 'Deployment frontend', 'Deployment recommender'], notes: ['At every waypoint of the mesh: decides calls to the Services and pods that use them.'] },
  ],
  // The waypoint takes calls addressed to pods too, and a waypoint applies a GatewayClass policy to every call it takes,
  // as it applies one aimed at it (policyattachment.go at Istio 1.32.0), so the note says so as the Gateway note does.
  [
    'the class istio-waypoint, from the root namespace, where the waypoint takes calls to pods too',
    withPolicies(WAYPOINT_FOR_ALL, aimedAt('istio-system', 'mesh-waypoints', { group: GATEWAY_API, kind: 'GatewayClass', name: 'istio-waypoint' })),
    'mesh-waypoints',
    { covers: ['Deployment cart', 'Deployment frontend', 'Deployment recommender'], notes: ['At every waypoint of the mesh: decides calls to the Services and pods that use them.'] },
  ],
  // recommender-a selects one of recommender's two pods and uses the waypoint by its namespace's label: the policy
  // covers recommender, whose pod it decides calls to.
  [
    'a Service target, the Service selecting one pod of two and using a waypoint',
    withPolicies(
      withServices(recommenderAs(WAYPOINT_SHOP, ['recommender-8f6b5d4c7-z5p9k', { slot: 'a' }], ['recommender-8f6b5d4c7-c4n7r', { slot: 'b' }]), service('shop', 'recommender-a', { slot: 'a' })),
      aimedAt('shop', 'recommender-a-callers', { group: '', kind: 'Service', name: 'recommender-a' }),
    ),
    'recommender-a-callers',
    { covers: ['Deployment recommender'], notes: ['At waypoint shop / waypoint, for calls to Service recommender-a.'] },
  ],
  [
    'a Service target in a cluster with no Gateway API',
    withPolicies(SHOP, RECOMMENDER_AT_SERVICE),
    'recommender-at-service',
    { covers: [], notes: ['Enforced nowhere: this cluster has no Gateway API, so it has no waypoint or Gateway to apply it.'] },
  ],
  // The group is served, so this is no cluster without a Gateway API, but not at v1, the one version netatlas reads.
  [
    'a Gateway target in a cluster that serves the Gateway API without v1',
    withPolicies({ ...WAYPOINT_SHOP, gateways: 'no-v1', gatewayClasses: 'no-v1' }, WAYPOINT_FRONTEND),
    'waypoint-frontend',
    { covers: [], notes: ['Not evaluated: the cluster serves the Gateway API without version v1, which netatlas reads.'] },
  ],
  ['a Service target, no such Service', withPolicies(WAYPOINT_SHOP, aimedAt('shop', 'search-callers', { group: '', kind: 'Service', name: 'search' })), 'search-callers', { covers: [], notes: ['Enforced nowhere: this namespace has no Service search.'] }],
  [
    'a Service target, the Service using no waypoint',
    withPolicies(withServices(WAYPOINT_SHOP, service('shop', 'recommender', { app: 'recommender' }, { 'istio.io/use-waypoint': 'none' })), RECOMMENDER_AT_SERVICE),
    'recommender-at-service',
    { covers: [], notes: ['Enforced nowhere: Service recommender uses no waypoint, and only a waypoint applies a policy attached to a Service.'] },
  ],
  [
    'the class istio-waypoint, from another namespace',
    withPolicies(WAYPOINT_SHOP, aimedAt('shop', 'shop-waypoints', { group: GATEWAY_API, kind: 'GatewayClass', name: 'istio-waypoint' })),
    'shop-waypoints',
    { covers: [], notes: ["Enforced nowhere: a policy attached to a GatewayClass applies only from the mesh's root namespace, istio-system."] },
  ],
  [
    'a Gateway target, a Gateway that is no waypoint',
    withPolicies(WITH_INGRESS_GATEWAY, aimedAt('shop', 'shop-gateway', { group: GATEWAY_API, kind: 'Gateway', name: 'shop-ingress' })),
    'shop-gateway',
    { covers: [], notes: ['Not evaluated: attached to Gateway shop-ingress, which is no waypoint. netatlas does not evaluate policies attached to ingress gateways yet.'] },
  ],
  [
    'a ServiceEntry target',
    withPolicies(WAYPOINT_SHOP, aimedAt('shop', 'partner-api-callers', { group: 'networking.istio.io', kind: 'ServiceEntry', name: 'partner-api' })),
    'partner-api-callers',
    { covers: [], notes: ['Not evaluated: attached to ServiceEntry partner-api. netatlas does not evaluate policies for ServiceEntries yet.'] },
  ],
  [
    'a Gateway target where the role may not read Gateways',
    withPolicies({ ...WAYPOINT_SHOP, gateways: [], readErrors: [{ kind: 'gateways', reason: 'forbidden' }] }, WAYPOINT_FRONTEND),
    'waypoint-frontend',
    { covers: [], notes: ["Not evaluated: netatlas's role may not read Gateways."] },
  ],
  ['a Gateway target, no such Gateway', withPolicies(WAYPOINT_SHOP, aimedAt('shop', 'gone-callers', { group: GATEWAY_API, kind: 'Gateway', name: 'gone' })), 'gone-callers', { covers: [], notes: ['Enforced nowhere: this namespace has no Gateway gone.'] }],
  // A Service target whose waypoint netatlas cannot tell reads "Not evaluated" with the reason, as the refused kinds do.
  [
    'a Service target, the Service sending a share of its calls to a second waypoint',
    withPolicies(withServices(WAYPOINT_SHOP, service('shop', 'recommender', { app: 'recommender' }, { 'istio.io/use-waypoint-canary': 'waypoint-v2' })), RECOMMENDER_AT_SERVICE),
    'recommender-at-service',
    { covers: [], notes: ['Not evaluated: its Service recommender sends a share of its calls to a second waypoint, shop / waypoint-v2 (istio.io/use-waypoint-canary).'] },
  ],
])('policy notes %#: %s', (_name, r, name, expected) => {
  const row = policyRows([withShop(r)], { query: name })[0]?.rows.find((x) => x.name === name);
  expect(row && { covers: row.covers, notes: row.notes }).toStrictEqual(expected);
});

const twoCartPods: ClusterResources = {
  ...SHOP,
  pods: SHOP.pods.map((p) => (p.name === CART_PODS[0] || p.name === CART_PODS[1] ? { ...p, labels: { ...p.labels, version: '2' } } : p)),
};

it.each<[string, NetworkPolicyObject, ClusterResources, ReturnType<typeof coverage>]>([
  [
    "SHOP's cart-allow",
    cartAllow,
    SHOP,
    { chips: ['app = cart'], pods: CART_PODS, matchLine: '3 pods match now', workloadsLine: 'All of Deployment cart.', notCovered: ['frontend', 'recommender'], alsoCoveredBy: [ap('shop', 'cart-callers')] },
  ],
  [
    'part of a workload',
    networkPolicy('shop', 'cart-v2', { podSelector: { matchLabels: { app: 'cart', version: '2' } } }),
    twoCartPods,
    {
      chips: ['app = cart', 'version = 2'],
      pods: CART_PODS.slice(0, 2),
      matchLine: '2 pods match now',
      workloadsLine: 'Part of Deployment cart (2 of 3 pods).',
      notCovered: ['frontend', 'recommender'],
      alsoCoveredBy: [np('shop', 'cart-allow'), ap('shop', 'cart-callers')],
    },
  ],
  [
    'one pod',
    networkPolicy('shop', 'recommender-x', { podSelector: { matchLabels: { app: 'recommender' } } }),
    SHOP,
    { chips: ['app = recommender'], pods: ['recommender-8f6b5d4c7-z5p9k'], matchLine: '1 pod matches now', workloadsLine: 'All of Deployment recommender.', notCovered: ['cart', 'frontend'], alsoCoveredBy: [] },
  ],
  [
    'expressions as chips',
    networkPolicy('shop', 'web-or-mobile', {
      podSelector: {
        matchExpressions: [
          { key: 'app', operator: 'In', values: ['web', 'mobile'] },
          { key: 'tier', operator: 'Exists' },
          { key: 'zone', operator: 'NotIn', values: ['a'] },
          { key: 'legacy', operator: 'DoesNotExist' },
        ],
      },
    }),
    SHOP,
    {
      chips: ['app in (web, mobile)', 'tier exists', 'zone not in (a)', 'legacy does not exist'],
      pods: [],
      matchLine: '0 pods match now',
      workloadsLine: '',
      notCovered: ['cart', 'frontend', 'recommender'],
      alsoCoveredBy: [],
    },
  ],
])('coverage %#: %s', (_name, p, r, expected) => {
  expect(coverage(p, r)).toStrictEqual(expected);
});

// A namespace of 30 workloads, as a cluster with one namespace per team has: the workloads a policy does not cover are
// a count that unfolds into the list, not a sentence of 30 names.
describe('what a policy does not cover', () => {
  const MANY: ClusterResources = {
    ...SHOP,
    pods: [
      ...SHOP.pods,
      ...Array.from({ length: 30 }, (_, i) => {
        const name = `app-${String(i + 1).padStart(2, '0')}`;
        return deployment('many', name, [`${name}-5d8c7b9f6-q4w2x`], []);
      }).flat(),
    ],
  };

  it('lists every workload of the namespace a policy matching none of them leaves out, and counts them', () => {
    const none = networkPolicy('many', 'nothing-allow', { podSelector: { matchLabels: { app: 'nothing' } } });
    expect([coverage(none, MANY).notCovered, notCoveredSummary(30)]).toStrictEqual([
      [
        'app-01',
        'app-02',
        'app-03',
        'app-04',
        'app-05',
        'app-06',
        'app-07',
        'app-08',
        'app-09',
        'app-10',
        'app-11',
        'app-12',
        'app-13',
        'app-14',
        'app-15',
        'app-16',
        'app-17',
        'app-18',
        'app-19',
        'app-20',
        'app-21',
        'app-22',
        'app-23',
        'app-24',
        'app-25',
        'app-26',
        'app-27',
        'app-28',
        'app-29',
        'app-30',
      ],
      'Not covered: 30 workloads',
    ]);
  });

  it('counts one workload in the singular, and says nothing when every workload is covered', () => {
    expect([notCoveredSummary(1), notCoveredSummary(0)]).toStrictEqual(['Not covered: 1 workload', undefined]);
  });

  // The filter matches part of a name in any case, and ignores the spaces around what is typed.
  it.each<[string, string, readonly string[]]>([
    ['any case', 'LOKI', ['loki-prod-gateway', 'loki-prod-read']],
    ['spaces around it', '  read ', ['loki-prod-read']],
    ['no match', 'zzz', []],
    ['nothing typed', '', ['loki-prod-gateway', 'loki-prod-read', 'grafana']],
  ])('matchingNames %#: %s', (_name, filter, expected) => {
    expect(matchingNames(['loki-prod-gateway', 'loki-prod-read', 'grafana'], filter)).toStrictEqual(expected);
  });

  it('shows the first five pods and folds the rest under a count', () => {
    const eight = ['p-1', 'p-2', 'p-3', 'p-4', 'p-5', 'p-6', 'p-7', 'p-8'];
    expect([podsShown(eight), podsShown(['p-1', 'p-2', 'p-3']), morePodsWords(3), morePodsWords(1)]).toStrictEqual([
      { shown: ['p-1', 'p-2', 'p-3', 'p-4', 'p-5'], more: 3 },
      { shown: ['p-1', 'p-2', 'p-3'], more: 0 },
      'and 3 more pods',
      'and 1 more pod',
    ]);
  });
});

// The section of the Policies view that lists the NetworkPolicy Kubescape suggests for each workload it has a record of.
describe("Kubescape's suggestions in the Policies view", () => {
  /** The cluster of `r`, with `records` read from Kubescape: the records of traffic and shop unless others are given. */
  const observedCluster = (r: ClusterResources, records: readonly unknown[] = TRAFFIC_RECORDS): ClusterSnapshot => ({
    ...PROD,
    name: 'atlas-b',
    resources: r,
    connections: { state: 'read', at: new Date('2026-11-29T14:53:00Z'), data: dataOf(records) },
  });
  /** The observed fixture as atlas-b runs it: late's records name a workload atlas-b does not run (scripts/e2e/kubescape.sh). */
  const AS_ATLAS_B = withoutPods(trafficResources(), 'traffic/Deployment/late');
  const workloadsOf = (rows: ReturnType<typeof suggestedRows>) => rows.map((r) => `${r.namespace} / ${r.name}`);

  // No policy restricts who may call recommender or client; server-allow restricts server. The second row tells the
  // order apart from one by namespace and name: recommender, restricted there, comes after client.
  it.each<[string, ClusterSnapshot[], { cluster?: string; query?: string }, string[]]>([
    ['open workloads first, then the others', [observedCluster(AS_ATLAS_B)], {}, ['shop / recommender', 'traffic / client', 'traffic / server']],
    ['a workload a policy restricts after the open ones, whatever its name', [observedCluster(withPolicies(AS_ATLAS_B, RECOMMENDER_IN_FROM_CLIENT))], {}, ['traffic / client', 'shop / recommender', 'traffic / server']],
    ['the search server keeps one row', [observedCluster(AS_ATLAS_B)], { query: 'server' }, ['traffic / server']],
    // The search reads the namespace, the workload's name and Kubescape's name for the policy, as the policy
    // list's own search reads its fields: part of one, ignoring case and the spaces around the query.
    ['the search matches the namespace, ignoring case and spaces around it', [observedCluster(AS_ATLAS_B)], { query: '  SHOP  ' }, ['shop / recommender']],
    ["the search matches Kubescape's name for the policy, ignoring case", [observedCluster(AS_ATLAS_B)], { query: 'Deployment-C' }, ['traffic / client']],
    ['a cluster netatlas holds no records of offers none', [PROD], {}, []],
  ])('suggestedRows %#: %s', (_name, clusters, filter, expected) => {
    expect(workloadsOf(suggestedRows(clusters, filter))).toStrictEqual(expected);
  });

  it('each row names its cluster, the state of its record, how many NetworkPolicies select it, whether it is open, and its page', () => {
    expect(suggestedRows([observedCluster(AS_ATLAS_B)], {})).toStrictEqual([
      { cluster: 'atlas-b', namespace: 'shop', name: 'recommender', state: 'started late', selectedBy: 'selected by no NetworkPolicy', open: true, href: '/policies/atlas-b/shop/suggested/deployment/recommender' },
      { cluster: 'atlas-b', namespace: 'traffic', name: 'client', state: 'started late', selectedBy: 'selected by no NetworkPolicy', open: true, href: '/policies/atlas-b/traffic/suggested/deployment/client' },
      { cluster: 'atlas-b', namespace: 'traffic', name: 'server', state: 'started late', selectedBy: 'selected by 1 NetworkPolicy', open: false, href: '/policies/atlas-b/traffic/suggested/deployment/server' },
    ]);
  });

  /** recommender's record as Kubescape writes it while it still learns the container. */
  const RECOMMENDER_LEARNING = withStatus(RECORDS.recommender, 'ready');
  /** client with a fifth container, extra, that Kubescape has no record of. */
  const CLIENT_WITH_EXTRA = withPods(AS_ATLAS_B, 'traffic/Deployment/client', (p) => withAppContainers(p, ['to-server', 'recommender', 'outside-http', 'outside-tcp', 'extra']));

  // Every workload with a current record has a row, offered or not; istiod and coredns, with none, have no row.
  it.each<[string, ClusterSnapshot, [string, string][]]>([
    // late runs in the observed fixture as the trial ran it, and Kubescape watched its container from the start.
    [
      "complete: a record Kubescape kept from each container's start",
      observedCluster(trafficResources()),
      [
        ['shop / recommender', 'started late'],
        ['traffic / client', 'started late'],
        ['traffic / late', 'complete'],
        ['traffic / server', 'started late'],
      ],
    ],
    // recommender, open and still learning, comes after client, open and offered, though shop sorts first; and before
    // server, offered but restricted by server-allow.
    [
      'still learning: listed among the open workloads after the offered ones',
      observedCluster(AS_ATLAS_B, replacing(TRAFFIC_RECORDS, RECORDS.recommender, RECOMMENDER_LEARNING)),
      [
        ['traffic / client', 'started late'],
        ['shop / recommender', 'still learning'],
        ['traffic / server', 'started late'],
      ],
    ],
    [
      'not recorded: a container with no record',
      observedCluster(CLIENT_WITH_EXTRA),
      [
        ['shop / recommender', 'started late'],
        ['traffic / client', 'not recorded'],
        ['traffic / server', 'started late'],
      ],
    ],
  ])('the state of each record, %s', (_name, cluster, expected) => {
    expect(suggestedRows([cluster], {}).map((r) => [`${r.namespace} / ${r.name}`, r.state])).toStrictEqual(expected);
  });

  // One is in the rows above: server-allow alone selects server.
  it('counts the NetworkPolicies that select a workload: none, or several', () => {
    const twoOnServer = withPolicies(AS_ATLAS_B, networkPolicy('traffic', 'server-nothing-in', { podSelector: app('server'), policyTypes: ['Ingress'], ingress: [] }));
    expect(suggestedRows([observedCluster(twoOnServer)], {}).map((r) => [`${r.namespace} / ${r.name}`, r.selectedBy])).toStrictEqual([
      ['shop / recommender', 'selected by no NetworkPolicy'],
      ['traffic / client', 'selected by no NetworkPolicy'],
      ['traffic / server', 'selected by 2 NetworkPolicies'],
    ]);
  });

  // The reader gives a kind netatlas may not list as an empty list, which must not read as no policy: server-allow
  // selects server in this cluster.
  it('says it cannot read the NetworkPolicies where its role may not list them', () => {
    const forbidden: ClusterResources = { ...AS_ATLAS_B, networkPolicies: [], readErrors: [...AS_ATLAS_B.readErrors, { kind: 'networkpolicies', reason: 'forbidden' }] };
    expect(suggestedRows([observedCluster(forbidden)], {}).map((r) => [`${r.namespace} / ${r.name}`, r.selectedBy])).toStrictEqual([
      ['shop / recommender', 'cannot read NetworkPolicies'],
      ['traffic / client', 'cannot read NetworkPolicies'],
      ['traffic / server', 'cannot read NetworkPolicies'],
    ]);
  });

  const AT = new Date('2026-12-05T10:00:00.000Z');
  const NOT_READ_YET: ClusterSnapshot = { name: 'new-1', status: { state: 'connecting' }, synced: false };
  /** atlas-b as read, with no connections of Kubescape yet. */
  const ATLAS_B: ClusterSnapshot = { ...PROD, name: 'atlas-b', resources: AS_ATLAS_B };
  const withConnections = (connections: ConnectionsSnapshot): ClusterSnapshot => ({ ...ATLAS_B, connections });
  const NOT_ANSWERING = { state: 'unavailable', since: AT, reason: "Kubescape's storage did not answer" } as const;

  // The suggestions are the records netatlas holds, so their count is short while a cluster's records are not read, or
  // are refused, or Kubescape does not answer and nothing is kept from before; a Kubescape that is not there offers none.
  it.each<[string, readonly ClusterSnapshot[], boolean]>([
    ['the records read', [observedCluster(AS_ATLAS_B)], false],
    ['a cluster not read yet', [NOT_READ_YET], true],
    ['connections not read yet', [ATLAS_B], true],
    ['connections connecting', [withConnections({ state: 'connecting' })], true],
    ['the records refused', [withConnections({ state: 'forbidden', since: AT })], true],
    ['Kubescape not answering, with nothing read before', [withConnections({ ...NOT_ANSWERING, last: null })], true],
    ['Kubescape not answering, with records kept from before', [withConnections({ ...NOT_ANSWERING, last: { at: AT, data: dataOf(TRAFFIC_RECORDS) } })], false],
    // The same rule as the Outbound page's: a last read that held no record leaves nothing to show.
    ['Kubescape not answering, with a last read that held no record', [withConnections({ ...NOT_ANSWERING, last: { at: AT, data: dataOf([]) } })], true],
    ['Kubescape not installed', [withConnections({ state: 'not-installed', since: AT })], false],
    ['a Kubescape that does not serve the connections', [withConnections({ state: 'not-served', since: AT })], false],
    ['one cluster read, another connecting', [observedCluster(AS_ATLAS_B), { ...PROD, resources: SHOP, connections: { state: 'connecting' } }], true],
  ])('suggestionsMayMiss: %s', (_case, clusters, expected) => {
    expect(suggestionsMayMiss(clusters)).toBe(expected);
  });

  // What a screen reader hears after a search of the Policies view: the policies, then the suggestions.
  describe('policiesSentence', () => {
    /** SHOP as the role reads it when it may not list NetworkPolicies: the kind is an empty list, and refused. */
    const REFUSED: ClusterSnapshot = withShop({ ...SHOP, networkPolicies: [], readErrors: [{ kind: 'networkpolicies', reason: 'forbidden' }] });
    /** A cluster with nothing to list and nothing refused. */
    const NO_POLICIES: ClusterSnapshot = withShop({ ...SHOP, networkPolicies: [], authorizationPolicies: [] });

    /** What the view hands the sentence: what it worked out for its own rows, never worked out again. */
    const sentenceOf = (clusters: readonly ClusterSnapshot[], filter: { cluster?: string; query?: string }): string => {
      const query = filter.query ?? '';
      const shown = clusters.filter((c) => filter.cluster === undefined || c.name === filter.cluster);
      const parts = policyRows(clusters, filter).map((g) => {
        const c = shown.find((x) => x.name === g.cluster);
        return { cluster: filter.cluster === undefined ? g.cluster : null, rows: g.rows.length, more: c ? policiesMayMiss([c], query) : false, empty: g.empty };
      });
      return policiesSentence(parts, { count: suggestedRows(clusters, filter).length, more: suggestionsMayMiss(shown) }, query);
    };

    it.each<[string, readonly ClusterSnapshot[], { cluster?: string; query?: string }, string]>([
      ['a count with nothing missed', [PROD], { query: 'cart' }, '2 policies match the search.'],
      ['no search, a count with nothing missed', [PROD], {}, '7 policies.'],
      ['a count that may be short', [REFUSED], { query: 'cart' }, '1 or more policies match the search.'],
      ['a cluster not read yet, no search', [NOT_READ_YET], {}, '0 or more policies.'],
      ['none left, nothing missed, one cluster shown', [PROD, DEV], { cluster: 'dev-eu', query: 'zzz' }, 'No policy matches the search.'],
      ['none left, nothing missed, every cluster shown', [PROD, DEV], { query: 'zzz' }, 'prod-eu-1: No policy matches the search. dev-eu: No policy matches the search.'],
      ['no policy at all, one cluster shown', [NO_POLICIES], { cluster: 'prod-eu-1' }, 'This cluster has no policies.'],
      ['no policy at all, every cluster shown', [NO_POLICIES], {}, 'prod-eu-1: This cluster has no policies.'],
      ['none left while something may be missed', [REFUSED], { query: 'zzz' }, '0 or more policies match the search.'],
      // A cluster that is not shown cannot make the count short.
      ['a cluster not shown, not read yet', [PROD, NOT_READ_YET], { cluster: 'prod-eu-1', query: 'cart' }, '2 policies match the search.'],
    ])('%s', (_case, clusters, filter, expected) => {
      expect(sentenceOf(clusters, filter)).toBe(expected);
    });

    // The sentence works from the parts alone: the count of each cluster, whether it may be short, its own empty sentence.
    it.each<[string, Parameters<typeof policiesSentence>, string]>([
      ['a count, no suggestions', [[{ cluster: null, rows: 2, more: false, empty: 'This cluster has no policies.' }], { count: 0, more: false }, 'cart'], '2 policies match the search.'],
      [
        'two clusters, the counts add up and one that may be short makes the sum so',
        [
          [
            { cluster: 'a', rows: 2, more: false, empty: 'x' },
            { cluster: 'b', rows: 1, more: true, empty: 'y' },
          ],
          { count: 0, more: false },
          '',
        ],
        '3 or more policies.',
      ],
      [
        'none left in two clusters, each named, a cluster with nothing to say left out',
        [
          [
            { cluster: 'a', rows: 0, more: false, empty: 'No policy matches the search.' },
            { cluster: 'b', rows: 0, more: false, empty: '' },
            { cluster: 'c', rows: 0, more: false, empty: 'No policy matches the search.' },
          ],
          { count: 0, more: false },
          'zzz',
        ],
        'a: No policy matches the search. c: No policy matches the search.',
      ],
      ['suggestions that may be short, one counted', [[{ cluster: null, rows: 1, more: false, empty: '' }], { count: 1, more: true }, ''], '1 policy. 1 or more suggestions of Kubescape.'],
    ])('from the parts: %s', (_case, args, expected) => {
      expect(policiesSentence(...args)).toBe(expected);
    });

    // The first server-allow of atlas-b is its one policy; the search server keeps one suggestion of three.
    it.each<[string, readonly ClusterSnapshot[], { cluster?: string; query?: string }, string]>([
      ['suggestions read, no search', [observedCluster(AS_ATLAS_B)], {}, '1 policy. 3 suggestions of Kubescape.'],
      ['suggestions read, a search', [observedCluster(AS_ATLAS_B)], { query: 'server' }, '1 policy matches the search. 1 suggestion of Kubescape matches the search.'],
      ['suggestions that may be short beside a cluster read in full', [observedCluster(AS_ATLAS_B), PROD], { query: 'server' }, '1 policy matches the search. 1 or more suggestions of Kubescape match the search.'],
      // No suggestion to count adds no sentence, even where the records may be missing.
      ['no suggestion, records that may be missing', [PROD], { query: 'cart' }, '2 policies match the search.'],
    ])('with Kubescape: %s', (_case, clusters, filter, expected) => {
      expect(sentenceOf(clusters, filter)).toBe(expected);
    });
  });
});

// Cilium's two kinds in the policy list, beside NetworkPolicies and AuthorizationPolicies.
describe("Cilium's policies in the policy list", () => {
  const tcp8080 = { ports: [{ port: '8080', protocol: 'TCP' }] };
  const cartIn = cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('client')], toPorts: [tcp8080] }] } });
  /** A cluster-wide deny of every caller in legacy to every cart, shop's and legacy's. */
  const refuseLegacy = ccnp('refuse-legacy-to-cart', { spec: { endpointSelector: app('cart'), ingressDeny: [{ fromEndpoints: [{ matchLabels: { 'k8s:io.kubernetes.pod.namespace': 'legacy' } }] }] } });
  /** The row of the policy `name` in the list of `r`. */
  const rowNamed = (r: ClusterResources, name: string) => policyRows([withShop(r)], { query: name })[0]?.rows.find((x) => x.name === name);
  const notesOf = (r: ClusterResources, name: string) => rowNamed(r, name)?.notes;

  it('links a cluster-wide policy to its page with no namespace, and a namespaced one with its namespace', () => {
    expect([
      policyHref('c', { kind: 'CiliumClusterwideNetworkPolicy', namespace: '', name: 'refuse-legacy-to-cart' }),
      policyHref('c', { kind: 'CiliumNetworkPolicy', namespace: 'shop', name: 'cart-in' }),
    ]).toStrictEqual(['/policies/c/ciliumclusterwidenetworkpolicies/refuse-legacy-to-cart', '/policies/c/shop/ciliumnetworkpolicies/cart-in']);
  });

  // A cluster-wide policy belongs to no namespace, so it sorts first; it selects the cart of shop and the cart of legacy.
  it('lists each policy with its kind, its namespace or cluster-wide, and the workloads it covers, the cluster-wide policy first', () => {
    const [group] = policyRows([withShop(withCilium(CILIUM, cartIn, refuseLegacy))], {});
    expect(group?.rows.map((r) => [r.name, r.kind, r.namespaceText, r.covers])).toStrictEqual([
      ['refuse-legacy-to-cart', 'CiliumClusterwideNetworkPolicy', 'cluster-wide', ['Deployment cart', 'Deployment cart']],
      ['gateway-allow', 'NetworkPolicy', 'ingress', ['Deployment gateway']],
      ['api-allow', 'NetworkPolicy', 'payments', ['Deployment api']],
      ['api-callers', 'AuthorizationPolicy', 'payments', ['Deployment api']],
      ['postgres-allow', 'NetworkPolicy', 'payments', ['Deployment postgres']],
      ['cart-allow', 'NetworkPolicy', 'shop', ['Deployment cart']],
      ['cart-callers', 'AuthorizationPolicy', 'shop', ['Deployment cart']],
      ['cart-in', 'CiliumNetworkPolicy', 'shop', ['Deployment cart']],
      ['frontend-allow', 'NetworkPolicy', 'shop', ['Deployment frontend']],
    ]);
  });

  // Cilium takes an object whole or not at all, so one faulty rule among its specs leaves the whole policy doing nothing.
  it('says that Cilium refused a policy one of whose rules fails Cilium\'s check, in the words Cilium writes, and nothing of one whose rules all pass', () => {
    const valid: CiliumRule = { endpointSelector: app('client'), egress: [{ toEndpoints: [app('cart')] }] };
    const faulty: CiliumRule = { endpointSelector: app('client'), egress: [{ toEndpoints: [app('cart')], toCIDR: ['203.0.113.0/24'] }] };
    // Cilium walks a Go map of the rule's peer fields to name the two it found, so either may come first.
    const refused = (why: string) => `Cilium refused this policy, so it does nothing: ${why}`;
    expect([
      notesOf(withCilium(CILIUM, cnp('shop', 'client-out', { specs: [valid, faulty] })), 'client-out'),
      notesOf(withCilium(CILIUM, cnp('shop', 'client-out', { specs: [valid, valid] })), 'client-out'),
    ]).toStrictEqual([
      [expect.toBeOneOf([refused('combining ToEndpoints and ToCIDR is not supported yet'), refused('combining ToCIDR and ToEndpoints is not supported yet')])],
      [],
    ]);
  });

  /** shop's client calling out through these egress rules. */
  const clientOut = (...egress: CiliumEgressRule[]) => cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress } });
  /** A cluster-wide policy for the control-plane nodes, which only a host policy selects. */
  const nodesIn: CiliumPolicyObject = ccnp('nodes-in', { spec: { nodeSelector: { matchLabels: { 'node-role.kubernetes.io/control-plane': '' } }, ingress: [{ fromEntities: ['cluster'] }] } });

  it.each<[string, () => ClusterResources, string, string[]]>([
    ['a rule with a field netatlas does not know', () => withCilium(CILIUM, clientOut({ toFoo: [] })), 'client-out', ['Not evaluated: it uses toFoo, which netatlas does not know']],
    // Both rules give the same reason, which the list says once.
    ['two rules with the same field netatlas does not know', () => withCilium(CILIUM, clientOut({ toFoo: [] }, { toFoo: [] })), 'client-out', ['Not evaluated: it uses toFoo, which netatlas does not know']],
    ['Cilium never enforcing', () => withCilium(withSettings(CILIUM, { mode: 'never' }), cartIn), 'cart-in', ["Not enforced: Cilium's policy enforcement mode is never."]],
    ['Cilium in audit mode', () => withCilium(withSettings(CILIUM, { audit: true }), cartIn), 'cart-in', ['Not enforced: Cilium is in audit mode.']],
    // Cilium's agent may run under another name, as a managed dataplane names its DaemonSet, so finding none is no proof.
    ['no Cilium agent netatlas knows in the cluster', () => withoutCiliumAgent(withCilium(CILIUM, cartIn)), 'cart-in', ['Cannot tell whether enforced: netatlas found no Cilium agent it knows in this cluster.']],
    ['a host policy, for nodes', () => withCilium(CILIUM, nodesIn), 'nodes-in', ['Host policy: netatlas does not evaluate policies for nodes yet.']],
    ['a policy Cilium enforces in its default mode, with rules netatlas evaluates', () => withCilium(CILIUM, cartIn), 'cart-in', []],
  ])('notes on a Cilium policy: %s', (_name, cluster, name, expected) => {
    expect(notesOf(cluster(), name)).toStrictEqual(expected);
  });

  // Each agent keeps the last version of a policy it took when Cilium refuses an edit, until it restarts: a policy whose
  // object was changed (generation above 1) may still be enforced as it was. The first version was never taken.
  it('says Cilium may still enforce the version before of a policy it refused after an edit, and that it does nothing where it refused the first version', () => {
    const refused = cnp('shop', 'client-in', {
      spec: { endpointSelector: app('client'), ingress: [{ fromEndpoints: [app('frontend')] }] },
      status: { conditions: [{ type: 'Valid', status: 'False', message: 'port must be specified' }] },
    });
    const withGeneration = (generation: number): CiliumPolicyObject => ({ ...refused, metadata: { ...refused.metadata, generation } });
    expect([notesOf(withCilium(CILIUM, withGeneration(2)), 'client-in'), notesOf(withCilium(CILIUM, withGeneration(1)), 'client-in')]).toStrictEqual([
      ['Cilium refused this version of the policy, and may still enforce the version before: port must be specified'],
      ['Cilium refused this policy, so it does nothing: port must be specified'],
    ]);
  });

  // Cilium can be set to leave NetworkPolicies to no one; a person reading the list must see why they do nothing there.
  it('says on each NetworkPolicy that Cilium does not enforce NetworkPolicies where it is set not to, and nothing where it enforces them', () => {
    expect([notesOf(withSettings(CILIUM, { k8sNetworkPolicy: false }), 'cart-allow'), notesOf(withSettings(CILIUM, { k8sNetworkPolicy: false }), 'api-allow'), notesOf(CILIUM, 'cart-allow')]).toStrictEqual([
      ['Not enforced: Cilium does not enforce NetworkPolicies in this cluster (enable-k8s-networkpolicy is false).'],
      ['Not enforced: Cilium does not enforce NetworkPolicies in this cluster (enable-k8s-networkpolicy is false).'],
      [],
    ]);
  });

  // A NetworkPolicy and a CiliumNetworkPolicy of one name in one namespace are a common step of a move to Cilium: the
  // picker tells them apart by kind, and names every other policy as before.
  it('names a policy in the picker by namespace and name, adding its kind only where another policy has the same namespace and name', () => {
    const refs: PolicyRef[] = [
      { kind: 'NetworkPolicy', namespace: 'shop', name: 'client-out' },
      { kind: 'CiliumNetworkPolicy', namespace: 'shop', name: 'client-out' },
      { kind: 'CiliumNetworkPolicy', namespace: 'shop', name: 'cart-in' },
      { kind: 'CiliumClusterwideNetworkPolicy', namespace: '', name: 'refuse-legacy-to-cart' },
    ];
    expect(refs.map((p) => pickerLabel(p, refs))).toStrictEqual([
      'shop / client-out (NetworkPolicy)',
      'shop / client-out (CiliumNetworkPolicy)',
      'shop / cart-in',
      'refuse-legacy-to-cart',
    ]);
  });

  it('names every kind it reads when the cluster holds none of them and the role may not list AuthorizationPolicies', () => {
    const r: ClusterResources = { ...CILIUM, networkPolicies: [], authorizationPolicies: [], ciliumPolicies: [], readErrors: [{ kind: 'authorizationpolicies', reason: 'forbidden' }] };
    const [group] = policyRows([withShop(r)], {});
    expect(group && { rows: group.rows.length, cannotRead: group.cannotRead, empty: group.empty }).toStrictEqual({
      rows: 0,
      cannotRead: ["Cannot read AuthorizationPolicies: netatlas's role does not allow it."],
      empty: 'No NetworkPolicies, CiliumNetworkPolicies or CiliumClusterwideNetworkPolicies in this cluster.',
    });
  });

  // By kind in the order of the kinds of line, then by name: here a name order alone would put cart-callers first.
  it("names the other policies that cover cart-allow's pods by kind, the namespaced Cilium kind, the cluster-wide one, then AuthorizationPolicies", () => {
    expect(coverage(cartAllow, withCilium(CILIUM, cartIn, refuseLegacy)).alsoCoveredBy).toStrictEqual([
      { kind: 'CiliumNetworkPolicy', namespace: 'shop', name: 'cart-in' },
      { kind: 'CiliumClusterwideNetworkPolicy', namespace: '', name: 'refuse-legacy-to-cart' },
      ap('shop', 'cart-callers'),
    ]);
  });

  it("says on a Cilium policy's page that it cannot read that kind where the role may not list it", () => {
    const forbiddenKinds: ClusterResources = {
      ...CILIUM,
      readErrors: [
        { kind: 'ciliumnetworkpolicies', reason: 'forbidden' },
        { kind: 'ciliumclusterwidenetworkpolicies', reason: 'forbidden' },
      ],
    };
    expect([missingPolicyText('prod-eu-1', forbiddenKinds, 'CiliumNetworkPolicy'), missingPolicyText('prod-eu-1', forbiddenKinds, 'CiliumClusterwideNetworkPolicy'), missingPolicyText('prod-eu-1', CILIUM, 'CiliumNetworkPolicy')]).toStrictEqual([
      "Cannot read CiliumNetworkPolicies: netatlas's role does not allow it.",
      "Cannot read CiliumClusterwideNetworkPolicies: netatlas's role does not allow it.",
      'This policy is no longer in the cluster.',
    ]);
  });
});
