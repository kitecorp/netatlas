import { describe, expect, it } from 'vitest';
import clientSuggested from './fixtures/kubescape/generatednetworkpolicies.traffic.deployment-client.json';
import {
  CLIENT_TO_SERVER_ON_8078,
  complete,
  observedOf,
  RECOMMENDER_CALLED_FROM_OUTSIDE,
  RECOMMENDER_IN_FROM_CLIENT,
  RECOMMENDER_STATUS_PORT,
  RECORDS,
  replacing,
  SERVER_CANARY,
  TRAFFIC_RECORDS,
  trafficResources,
  withoutPods,
  withPods,
} from './fixtures/observed';
import { ccnp, CILIUM, cnp, withCilium, withoutNetworkPolicies, withSettings } from './fixtures/cilium';
import { app, networkPolicy, SHOP, WITH_ISTIOD, withPolicies } from './fixtures/shop';
import { callersText, CANNOT_TELL_HEADING, CILIUM_ADDS_UP, firstTen, policyEffect, selectedByParts, type PolicyEffect } from './policy-effect';
import type { CiliumEgressRule, ClusterResources, IPBlock, NetworkPolicyObject, NetworkPolicySpec, PolicyPort } from './types';

const client = 'traffic/Deployment/client';
const server = 'traffic/Deployment/server';
const recommender = 'shop/Deployment/recommender';

/** Kubescape's suggestion for client as the draft starts it: the policy it wrote, under its own name. */
const CLIENT_DRAFT: NetworkPolicyObject = networkPolicy('traffic', 'deployment-client', clientSuggested.spec.spec as NetworkPolicySpec);

/** The draft with one of its egress rules removed, as the editor removes a row: 0 is 172.18.0.3/32 on TCP 8078, 4 is app=server on TCP 8080. */
const withoutEgressRule = (p: NetworkPolicyObject, index: number): NetworkPolicyObject =>
  networkPolicy(p.metadata.namespace, p.metadata.name, { ...p.spec, egress: (p.spec.egress ?? []).filter((_, i) => i !== index) });

/** UDP and TCP 53, as the editor's own Kubernetes DNS rule opens them. */
const DNS_BOTH: readonly PolicyPort[] = [
  { protocol: 'UDP', port: 53 },
  { protocol: 'TCP', port: 53 },
];

/** The draft with its Kubernetes DNS rule, 2, opening UDP and TCP 53 in place of Kubescape's UDP 53 alone. */
const WITH_EDITOR_DNS = networkPolicy('traffic', 'deployment-client', { ...CLIENT_DRAFT.spec, egress: (CLIENT_DRAFT.spec.egress ?? []).map((rule, i) => (i === 2 ? { ...rule, ports: DNS_BOTH } : rule)) });

/** A draft for shop's recommender, which no policy restricts in the shop, that lets only frontend in. */
const ONLY_FRONTEND_IN = networkPolicy('shop', 'deployment-recommender', { podSelector: app('recommender'), policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: app('frontend') }] }] });

/** A draft for recommender that lets nothing in. */
const RECOMMENDER_NOTHING_IN = networkPolicy('shop', 'deployment-recommender', { podSelector: app('recommender'), policyTypes: ['Ingress'], ingress: [] });

/**
 * A draft for recommender as Kubescape writes one for a workload that takes calls from outside the cluster: it lets in
 * only the address it saw, 203.0.113.7, and traffic / client, on TCP 8080.
 */
const FROM_SEEN_ADDRESS = networkPolicy('shop', 'deployment-recommender', {
  podSelector: app('recommender'),
  policyTypes: ['Ingress'],
  ingress: [
    { from: [{ ipBlock: { cidr: '203.0.113.7/32' } }], ports: [{ protocol: 'TCP', port: 8080 }] },
    { from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'traffic' } }, podSelector: app('client') }], ports: [{ protocol: 'TCP', port: 8080 }] },
  ],
});

/** A draft for recommender that lets in only the addresses of `ipBlock`, on TCP `port`: a number, or a container port's name. */
const recommenderFromBlock = (ipBlock: IPBlock, port: number | string) =>
  networkPolicy('shop', 'deployment-recommender', { podSelector: app('recommender'), policyTypes: ['Ingress'], ingress: [{ from: [{ ipBlock }], ports: [{ protocol: 'TCP', port }] }] });

/** A draft for recommender that lets in only 10.244.0.1, on `port`. */
const recommenderFromNode = (port: number | string) => recommenderFromBlock({ cidr: '10.244.0.1/32' }, port);

/** `r` with recommender's pod declaring RECOMMENDER_STATUS_PORT, so a rule can name the port 10.244.0.1 calls. */
const recommenderNamingItsPort = (r: ClusterResources) => withPods(r, recommender, (p) => ({ ...p, ports: [RECOMMENDER_STATUS_PORT] }));

/** A draft for server that lets nothing in, on the side server-allow already restricts. */
const NOTHING_IN = networkPolicy('traffic', 'deployment-server', { podSelector: app('server'), policyTypes: ['Ingress'], ingress: [] });

/** A draft for client that lets nothing in and leaves its egress open. */
const CLIENT_NOTHING_IN = networkPolicy('traffic', 'deployment-client', { podSelector: app('client'), policyTypes: ['Ingress'], ingress: [] });

/** A draft that restricts recommender's egress to Kubernetes DNS on UDP 53, as Kubescape writes that rule, and names no istiod. */
const ONLY_DNS_OUT = networkPolicy('shop', 'deployment-recommender', {
  podSelector: app('recommender'),
  policyTypes: ['Egress'],
  egress: [{ to: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'kube-system' } }, podSelector: { matchLabels: { 'k8s-app': 'kube-dns' } } }], ports: [{ protocol: 'UDP', port: 53 }] }],
});

/** A policy of the cluster with ONLY_DNS_OUT's rules: it restricts recommender's egress and not its ingress. */
const RECOMMENDER_EGRESS = networkPolicy('shop', 'recommender-egress', ONLY_DNS_OUT.spec);

/** client's four records of run 3 marked complete: a client Kubescape watched from its start. */
const COMPLETE_CLIENT_RECORDS = [RECORDS.clientToServer, RECORDS.clientRecommender, RECORDS.clientOutsideHttp, RECORDS.clientOutsideTcp].map((record) => complete(record));
const completeClient = () =>
  observedOf(
    trafficResources(),
    TRAFFIC_RECORDS.map((x) => COMPLETE_CLIENT_RECORDS.find((c) => c.metadata.name === x.metadata.name) ?? x),
    client,
  );

/** recommender's record in `r` with its call in from 10.244.0.1 on TCP 15021, beside client's call on TCP 8080. */
const recommenderCalledFromOutside = (r = trafficResources()) => observedOf(r, replacing(TRAFFIC_RECORDS, RECORDS.recommender, RECOMMENDER_CALLED_FROM_OUTSIDE), recommender);

/** Istio measured client calling server in the last 24 hours: its figures name the two workloads and no port. */
const CLIENT_TO_SERVER = [{ from: client, to: server }];

/** `r` where netatlas's role may not list NetworkPolicies: the reader gives the kind as an empty list, and says why. */
const policiesForbidden = (r: ClusterResources): ClusterResources => ({ ...r, networkPolicies: [], readErrors: [...r.readErrors, { kind: 'networkpolicies', reason: 'forbidden' }] });

const isEveryForm = (c: PolicyEffect['callers']): c is { readonly every: number; readonly only: readonly string[] } => !Array.isArray(c);

interface Row {
  readonly name: string;
  readonly actual: () => unknown;
  readonly expected: unknown;
}

// Rows named by whole sentences run as a loop, so Vitest does not cut their titles short.
const rows = (list: readonly Row[]) => {
  for (const { name, actual, expected } of list) it(name, () => expect(actual()).toStrictEqual(expected));
};

const MEASURED_SOME_PORTS = 'open only on TCP 8080: Istio does not record the port of the calls it measured, so netatlas cannot tell whether they would pass';
const DNS_OVER_TCP = "DNS answers too large for UDP use TCP 53. The editor's Kubernetes DNS rule allows both.";

// The line names each policy that selects the workload, linking to its editor. The parts come
// in the order the page writes them, so the page writes no sentence and joins no names: the words, then each policy's
// name with its editor page and the words between two names, or `none`. Every part has an href, null for plain words.
describe('the NetworkPolicies that select the workload now', () => {
  /** A policy's name in the line, linking to its editor page on atlas-b. */
  const linked = (namespace: string, name: string) => ({ text: name, href: `/policies/atlas-b/${namespace}/networkpolicies/${name}` });
  const words = (text: string) => ({ text, href: null });

  rows([
    {
      name: 'none selects traffic / client, and the line says none',
      actual: () => {
        const { selectedBy } = policyEffect(trafficResources(), client, CLIENT_DRAFT, null, null);
        return { selectedBy, parts: selectedByParts('atlas-b', { namespace: 'traffic', name: 'client' }, selectedBy) };
      },
      expected: { selectedBy: [], parts: [words('NetworkPolicies that select traffic / client now: '), words('none')] },
    },
    {
      name: 'server-allow selects traffic / server, and the line links its name to its editor',
      actual: () => {
        const { selectedBy } = policyEffect(trafficResources(), server, NOTHING_IN, null, null);
        return { selectedBy, parts: selectedByParts('atlas-b', { namespace: 'traffic', name: 'server' }, selectedBy) };
      },
      expected: {
        selectedBy: [{ kind: 'NetworkPolicy', namespace: 'traffic', name: 'server-allow' }],
        parts: [words('NetworkPolicies that select traffic / server now: '), linked('traffic', 'server-allow')],
      },
    },
    {
      name: 'a policy that restricts only its egress selects it too',
      actual: () => {
        const { selectedBy } = policyEffect(withPolicies(SHOP, RECOMMENDER_EGRESS), recommender, ONLY_FRONTEND_IN, null, null);
        return { selectedBy, parts: selectedByParts('atlas-b', { namespace: 'shop', name: 'recommender' }, selectedBy) };
      },
      expected: {
        selectedBy: [{ kind: 'NetworkPolicy', namespace: 'shop', name: 'recommender-egress' }],
        parts: [words('NetworkPolicies that select shop / recommender now: '), linked('shop', 'recommender-egress')],
      },
    },
    {
      // all-egress selects every pod of traffic; server-nothing-in and server-allow select server's pods by label.
      name: 'three policies select traffic / server: each name links to its editor, with a comma, then and, between them',
      actual: () => {
        const r = withPolicies(
          trafficResources(),
          networkPolicy('traffic', 'server-nothing-in', { podSelector: app('server'), policyTypes: ['Ingress'], ingress: [] }),
          networkPolicy('traffic', 'all-egress', { podSelector: {}, policyTypes: ['Egress'], egress: [{}] }),
        );
        return selectedByParts('atlas-b', { namespace: 'traffic', name: 'server' }, policyEffect(r, server, NOTHING_IN, null, null).selectedBy);
      },
      expected: [
        words('NetworkPolicies that select traffic / server now: '),
        linked('traffic', 'all-egress'),
        words(', '),
        linked('traffic', 'server-allow'),
        words(' and '),
        linked('traffic', 'server-nothing-in'),
      ],
    },
  ]);
});

describe('the callers it would refuse', () => {
  rows([
    {
      // No policy restricts recommender's ingress in the shop, so every other workload in the cluster may call it now:
      // the other 6 of the shop's 7 workloads (overview.test.ts), kube-system's coredns among them, which the map hides at first.
      name: 'for a workload no policy restricts: how many may call it now, and the one the draft lets in',
      actual: () => {
        const { callers } = policyEffect(SHOP, recommender, ONLY_FRONTEND_IN, null, null);
        return { callers, text: isEveryForm(callers) ? callersText(callers) : null };
      },
      expected: { callers: { every: 6, only: ['shop / frontend'] }, text: 'Every other workload in the cluster may call it now (6). With this policy: only shop / frontend.' },
    },
    {
      name: 'for a workload no policy restricts, a draft that lets nobody in: how many may call it now, and none',
      actual: () => {
        const { callers } = policyEffect(SHOP, recommender, RECOMMENDER_NOTHING_IN, null, null);
        return { callers, text: isEveryForm(callers) ? callersText(callers) : null };
      },
      expected: { callers: { every: 6, only: [] }, text: 'Every other workload in the cluster may call it now (6). With this policy: none.' },
    },
    {
      // Its callers stay as they are: only a policy that restricts its ingress refuses one.
      name: 'a draft that restricts only its egress refuses none of its callers',
      actual: () => policyEffect(SHOP, recommender, ONLY_DNS_OUT, null, null).callers,
      expected: [],
    },
    {
      // NetworkPolicies add up: server-allow still lets client in on TCP 8080 beside a policy that lets nothing in.
      name: 'a draft on a side another policy restricts refuses none of the callers that policy lets in',
      actual: () => policyEffect(trafficResources(), server, NOTHING_IN, null, null).callers,
      expected: [],
    },
  ]);
});

// The callers outside the cluster, as the destinations name the addresses outside: a draft that newly restricts ingress
// refuses every address it does not name.
describe('the callers from outside the cluster it would refuse', () => {
  rows([
    {
      name: 'a draft that lets in one address names the others it refuses',
      actual: () => policyEffect(trafficResources(), recommender, FROM_SEEN_ADDRESS, null, null).outsideCallers,
      expected: 'Any address outside the cluster this policy does not name, on every port',
    },
    {
      name: 'a draft that lets nobody in refuses every address',
      actual: () => policyEffect(trafficResources(), recommender, RECOMMENDER_NOTHING_IN, null, null).outsideCallers,
      expected: 'Any address outside the cluster, on every port',
    },
    {
      name: 'a draft that restricts only its egress refuses no address',
      actual: () => policyEffect(trafficResources(), recommender, ONLY_DNS_OUT, null, null).outsideCallers,
      expected: null,
    },
    {
      // server-allow lets in client alone, so no address may call server now.
      name: 'a draft on a side another policy already closes to every address refuses no address more',
      actual: () => policyEffect(trafficResources(), server, NOTHING_IN, null, null).outsideCallers,
      expected: null,
    },
  ]);
});

describe('the destinations it would no longer reach', () => {
  rows([
    {
      // Kubescape's DNS rule opens UDP 53 alone, and client may reach CoreDNS on every port now.
      name: 'Kubernetes DNS on every port but UDP 53, with why the editor adds TCP 53 too',
      actual: () =>
        policyEffect(trafficResources(), client, CLIENT_DRAFT, observedOf(trafficResources(), TRAFFIC_RECORDS, client), null).destinations.filter((d) => d.text.startsWith('Kubernetes DNS')),
      expected: [{ text: 'Kubernetes DNS, on every port but UDP 53', note: DNS_OVER_TCP }],
    },
    {
      // client may reach every workload and address on every port now; server-allow already lets it reach server on
      // TCP 8080 alone, which the draft keeps, so server is not listed. The workloads are in the order of their words,
      // where a capital comes before a small letter, so Kubernetes DNS is first.
      name: 'Kubernetes DNS first, then the other workloads by their words, each with the ports it would lose, and the addresses outside last',
      actual: () => policyEffect(trafficResources(), client, CLIENT_DRAFT, null, null).destinations,
      expected: [
        { text: 'Kubernetes DNS, on every port but UDP 53', note: DNS_OVER_TCP },
        { text: 'istio-system / istiod, on every port', note: null },
        { text: 'shop / recommender, on every port but TCP 8080', note: null },
        { text: 'traffic / late, on every port', note: null },
        { text: 'Any address outside the cluster this policy does not name, on every port', note: null },
      ],
    },
    {
      name: "with the editor's Kubernetes DNS rule, which keeps TCP 53 open too, Kubernetes DNS has no note",
      actual: () => policyEffect(trafficResources(), client, WITH_EDITOR_DNS, null, null).destinations.flatMap((d) => (d.text.startsWith('Kubernetes DNS') ? [d.note] : [])),
      expected: [null],
    },
    {
      // server lets client in on TCP 8080 and TCP 9090; the draft lets client reach it on TCP 8080 alone, so client
      // loses TCP 9090, which the line names.
      name: 'a destination that already let in some ports names the ports it would lose',
      actual: () => {
        const twoPorts = networkPolicy('traffic', 'server-two-ports', {
          podSelector: app('server'),
          policyTypes: ['Ingress'],
          ingress: [{ from: [{ podSelector: app('client') }], ports: [{ protocol: 'TCP', port: 8080 }, { protocol: 'TCP', port: 9090 }] }],
        });
        const draft = networkPolicy('traffic', 'deployment-client', { podSelector: app('client'), policyTypes: ['Egress'], egress: [{ to: [{ podSelector: app('server') }], ports: [{ protocol: 'TCP', port: 8080 }] }] });
        return policyEffect(withPolicies(trafficResources(), twoPorts), client, draft, null, null).destinations.filter((d) => d.text.startsWith('traffic / server'));
      },
      expected: [{ text: 'traffic / server, on TCP 9090', note: null }],
    },
    {
      // app=server selects server-canary's pods too, so each loses the same: the list names whose line each is, the
      // workload of the page first.
      name: 'a draft that also selects another workload names, for each line, the workload it is about',
      actual: () => {
        const r: ClusterResources = { ...trafficResources(), pods: [...trafficResources().pods, SERVER_CANARY] };
        const nothingOut = networkPolicy('traffic', 'deployment-server', { podSelector: app('server'), policyTypes: ['Egress'], egress: [] });
        return policyEffect(r, server, nothingOut, null, null).destinations.map((d) => d.text);
      },
      expected: ['traffic / server', 'traffic / server-canary'].flatMap((w) => [
        `${w}: Kubernetes DNS, on every port`,
        `${w}: istio-system / istiod, on every port`,
        `${w}: shop / recommender, on every port`,
        `${w}: traffic / client, on every port`,
        `${w}: traffic / late, on every port`,
        `${w}: Any address outside the cluster, on every port`,
      ]),
    },
  ]);
});

describe('the calls Kubescape saw that it would refuse', () => {
  rows([
    {
      name: 'none, for the unedited suggestion of a workload Kubescape watched from its start',
      actual: () => policyEffect(trafficResources(), client, CLIENT_DRAFT, completeClient(), null).seenRefused,
      expected: [],
    },
    {
      name: 'the call to 172.18.0.3 on TCP 8078, once its rule is removed',
      actual: () => policyEffect(trafficResources(), client, withoutEgressRule(CLIENT_DRAFT, 0), completeClient(), null).seenRefused,
      expected: ['172.18.0.3, TCP 8078'],
    },
    {
      // server-allow refuses client's call to server on TCP 8078 now, so the draft takes nothing from it.
      name: 'a call the policies refuse now is not listed beside the one the draft would refuse',
      actual: () => {
        const w = observedOf(trafficResources(), replacing(TRAFFIC_RECORDS, RECORDS.clientToServer, CLIENT_TO_SERVER_ON_8078), client);
        return policyEffect(trafficResources(), client, withoutEgressRule(CLIENT_DRAFT, 0), w, null).seenRefused;
      },
      expected: ['172.18.0.3, TCP 8078'],
    },
    {
      name: 'a call into it is named by its caller',
      actual: () => policyEffect(trafficResources(), recommender, RECOMMENDER_NOTHING_IN, observedOf(trafficResources(), TRAFFIC_RECORDS, recommender), null).seenRefused,
      expected: ['from traffic / client, TCP 8080'],
    },
    {
      name: 'a call in from an address outside the cluster, which no ingress rule of the draft admits, is listed by its address',
      actual: () => policyEffect(trafficResources(), recommender, RECOMMENDER_NOTHING_IN, recommenderCalledFromOutside(), null).seenRefused,
      expected: ['from 10.244.0.1, TCP 15021', 'from traffic / client, TCP 8080'],
    },
    {
      name: 'a call in from an address outside the cluster that an ingress rule admits on its port is not listed',
      actual: () => policyEffect(trafficResources(), recommender, recommenderFromNode(15021), recommenderCalledFromOutside(), null).seenRefused,
      expected: ['from traffic / client, TCP 8080'],
    },
    {
      name: 'a call in from an address outside the cluster that an ingress rule admits only on another port is listed',
      actual: () => policyEffect(trafficResources(), recommender, recommenderFromNode(15020), recommenderCalledFromOutside(), null).seenRefused,
      expected: ['from 10.244.0.1, TCP 15021', 'from traffic / client, TCP 8080'],
    },
    {
      name: 'a call in from an address outside the range an ingress rule admits is listed',
      actual: () => policyEffect(trafficResources(), recommender, recommenderFromBlock({ cidr: '10.245.0.0/24' }, 15021), recommenderCalledFromOutside(), null).seenRefused,
      expected: ['from 10.244.0.1, TCP 15021', 'from traffic / client, TCP 8080'],
    },
    {
      name: 'a call in from an address inside the range an ingress rule admits is not listed',
      actual: () => policyEffect(trafficResources(), recommender, recommenderFromBlock({ cidr: '10.244.0.0/24' }, 15021), recommenderCalledFromOutside(), null).seenRefused,
      expected: ['from traffic / client, TCP 8080'],
    },
    {
      name: 'a call in from an address that the except of an admitted range cuts out is listed',
      actual: () =>
        policyEffect(trafficResources(), recommender, recommenderFromBlock({ cidr: '10.244.0.0/24', except: ['10.244.0.1/32'] }, 15021), recommenderCalledFromOutside(), null).seenRefused,
      expected: ['from 10.244.0.1, TCP 15021', 'from traffic / client, TCP 8080'],
    },
    {
      // On ingress Kubernetes resolves a port's name on the pod the call goes into, here to TCP 15021.
      name: 'a call in from an address that an ingress rule admits on a port named on its pod is not listed',
      actual: () => {
        const r = recommenderNamingItsPort(trafficResources());
        return policyEffect(r, recommender, recommenderFromNode(RECOMMENDER_STATUS_PORT.name), recommenderCalledFromOutside(r), null).seenRefused;
      },
      expected: ['from traffic / client, TCP 8080'],
    },
    {
      name: 'a call in from an address that an ingress rule admits on a port name its pod does not declare is listed',
      actual: () => policyEffect(trafficResources(), recommender, recommenderFromNode(RECOMMENDER_STATUS_PORT.name), recommenderCalledFromOutside(), null).seenRefused,
      expected: ['from 10.244.0.1, TCP 15021', 'from traffic / client, TCP 8080'],
    },
    {
      // Once a policy selects recommender for calls in, a draft can only let more in, so it takes nothing from either call.
      name: 'a call in from an address outside the cluster that the policies in force refuse already is not listed',
      actual: () => {
        const r = withPolicies(trafficResources(), RECOMMENDER_IN_FROM_CLIENT);
        return policyEffect(r, recommender, RECOMMENDER_NOTHING_IN, recommenderCalledFromOutside(r), null).seenRefused;
      },
      expected: [],
    },
    {
      name: 'a call in from an address outside the cluster is not listed when the draft does not restrict ingress',
      actual: () => policyEffect(trafficResources(), recommender, ONLY_DNS_OUT, recommenderCalledFromOutside(), null).seenRefused,
      expected: [],
    },
  ]);
});

describe('the calls Istio measured that it would refuse', () => {
  rows([
    {
      name: 'a draft that leaves no port open from client to server refuses the measured calls on every port',
      actual: () => policyEffect(trafficResources(), client, withoutEgressRule(CLIENT_DRAFT, 4), null, CLIENT_TO_SERVER).measuredRefused,
      expected: [{ pair: 'traffic / client to traffic / server', text: 'refused on every port' }],
    },
    {
      // server-allow already lets client reach server on TCP 8080 alone, and the draft keeps it: the pair may make the
      // same calls with the draft as without it, so it is no call the draft would refuse.
      name: 'a pair whose ports the draft does not change is not listed',
      actual: () => policyEffect(trafficResources(), client, CLIENT_DRAFT, null, CLIENT_TO_SERVER).measuredRefused,
      expected: [],
    },
    {
      // client may reach recommender on every port now, and the draft keeps TCP 8080 alone.
      name: 'a draft that leaves TCP 8080 open cannot say whether the measured calls pass, since Istio names no port',
      actual: () => policyEffect(trafficResources(), client, CLIENT_DRAFT, null, [{ from: client, to: recommender }]).measuredRefused,
      expected: [{ pair: 'traffic / client to shop / recommender', text: MEASURED_SOME_PORTS }],
    },
    {
      // SHOP_TRAFFIC's 24-hour pair (fixtures/traffic.ts): api calling postgres, which a draft on recommender does not touch.
      name: 'a pair the workload is not one of is not listed',
      actual: () => policyEffect(SHOP, recommender, ONLY_FRONTEND_IN, null, [{ from: 'payments/Deployment/api', to: 'payments/Deployment/postgres' }]).measuredRefused,
      expected: [],
    },
    {
      // Istio's last 24 hours may name a workload that has gone since: there is no port left to close.
      name: 'a pair one of whose workloads no longer runs is not listed',
      actual: () => policyEffect(withoutPods(trafficResources(), server), client, CLIENT_DRAFT, null, CLIENT_TO_SERVER).measuredRefused,
      expected: [],
    },
    {
      // The call Kubescape saw from client to shop's recommender, as Istio would measure it.
      name: 'a pair the draft leaves every port open between is not listed',
      actual: () => policyEffect(trafficResources(), client, CLIENT_NOTHING_IN, null, [{ from: client, to: recommender }]).measuredRefused,
      expected: [],
    },
  ]);
});

describe('what the mesh needs and would lose', () => {
  rows([
    {
      // The whole sentence, its workload first, as the Overview's line about the mesh's egress writes it (overview.test.ts),
      // the draft named as the policy that leaves istiod out.
      name: "a sidecar's workload whose egress the draft restricts with no rule to istiod cannot reach istiod",
      actual: () => policyEffect(WITH_ISTIOD, recommender, ONLY_DNS_OUT, null, null).meshGaps,
      expected: ['shop / recommender cannot reach istiod on TCP 15012 (deployment-recommender). New pods do not become ready while these policies apply: their sidecar waits for configuration from istiod.'],
    },
  ]);
});

describe('whether a NetworkPolicy enforcer runs', () => {
  rows([
    {
      name: "the shop runs Calico's DaemonSet",
      actual: () => policyEffect(SHOP, recommender, ONLY_FRONTEND_IN, null, null).noEnforcer,
      expected: false,
    },
    {
      name: 'the shop without its Calico DaemonSet has no enforcer',
      actual: () => policyEffect({ ...SHOP, enforcer: null }, recommender, ONLY_FRONTEND_IN, null, null).noEnforcer,
      expected: true,
    },
    {
      // The Overview says it cannot read the enforcer here, not that none was found.
      name: 'a role that may not list DaemonSets does not say that no enforcer runs',
      actual: () => policyEffect({ ...SHOP, enforcer: null, readErrors: [{ kind: 'daemonsets', reason: 'forbidden' }] }, recommender, ONLY_FRONTEND_IN, null, null).noEnforcer,
      expected: false,
    },
    {
      // The enforcer is read from the DaemonSets, which the role may read, so the warning stands without the policies.
      name: 'with no enforcer found, the warning stands where NetworkPolicies cannot be read',
      actual: () => policyEffect(policiesForbidden({ ...trafficResources(), enforcer: null }), client, CLIENT_DRAFT, null, null).noEnforcer,
      expected: true,
    },
  ]);
});

/**
 * The whole effect where the policies the draft adds up with cannot be read: nothing is worked out from the empty list
 * the reader gives, each list is empty, and the sentence is the one the Overview shows for that kind (cannotReadLine,
 * as overview.test.ts pins it). The enforcer is read from the DaemonSets, which the role may read here.
 */
const NOTHING_READ = {
  selectedBy: [],
  callers: [],
  destinations: [],
  seenRefused: [],
  measuredRefused: [],
  meshGaps: [],
  outsideCallers: null,
  noEnforcer: false,
  cannotRead: "Cannot read NetworkPolicies: netatlas's role does not allow it.",
  cannotTell: [],
  ciliumAddsUp: false,
  notEnforced: null,
};

describe('a cluster whose NetworkPolicies netatlas may not read', () => {
  rows([
    {
      // With the policies read, the draft refuses callers, destinations and a measured pair here.
      name: 'no selecting policy, caller, destination, seen call or measured pair is listed, and the sentence says why',
      actual: () => {
        const r = policiesForbidden(trafficResources());
        return policyEffect(r, client, CLIENT_DRAFT, observedOf(r, TRAFFIC_RECORDS, client), CLIENT_TO_SERVER);
      },
      expected: NOTHING_READ,
    },
    {
      // With the policies read, the draft keeps recommender's sidecar from istiod here.
      name: 'no gap of the mesh is listed, and the sentence says why',
      actual: () => policyEffect(policiesForbidden(WITH_ISTIOD), recommender, ONLY_DNS_OUT, null, null),
      expected: NOTHING_READ,
    },
    {
      name: 'a cluster whose NetworkPolicies netatlas reads has no such sentence',
      actual: () => policyEffect(trafficResources(), client, CLIENT_DRAFT, null, null).cannotRead,
      expected: null,
    },
  ]);
});

// The draft is still a NetworkPolicy, judged beside Cilium's policies and settings as Cilium enforces them together.
describe('what would change in a cluster that runs Cilium', () => {
  const cart = 'shop/Deployment/cart';
  const tcp8080 = { ports: [{ port: '8080', protocol: 'TCP' }] };
  /** Cart open both ways: the Cilium cluster without cart-allow, so nothing restricts who may call cart. */
  const cartOpen = () => withoutNetworkPolicies(CILIUM, 'cart-allow');
  /** A draft for cart that lets in legacy's client on TCP 8080. */
  const legacyClientIn = networkPolicy('shop', 'deployment-cart', {
    podSelector: app('cart'),
    policyTypes: ['Ingress'],
    ingress: [{ from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'legacy' } }, podSelector: app('client') }], ports: [{ protocol: 'TCP', port: 8080 }] }],
  });
  /** A draft for cart that lets in shop's client on every port. */
  const shopClientIn = networkPolicy('shop', 'deployment-cart', { podSelector: app('cart'), policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: app('client') }] }] });
  /**
   * A cluster-wide deny of every caller in legacy to cart on TCP 8080. It turns default deny off for ingress, so cart's
   * ingress stays open until the draft restricts it.
   */
  const refuseLegacy = ccnp('refuse-legacy-to-cart', {
    spec: {
      endpointSelector: app('cart'),
      enableDefaultDeny: { ingress: false },
      ingressDeny: [{ fromEndpoints: [{ matchLabels: { 'k8s:io.kubernetes.pod.namespace': 'legacy' } }], toPorts: [tcp8080] }],
    },
  });
  /** A Cilium policy that puts cart's ingress in default deny and lets in shop's client on TCP 8080. */
  const cartIn = cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('client')], toPorts: [tcp8080] }] } });
  /** shop's client calling cart through one egress rule of its own. */
  const clientOut = (entry: CiliumEgressRule) => cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [entry] } });

  rows([
    {
      // Cart is open, and the Cilium cluster runs 10 workloads, so 9 others may call cart now.
      name: "a caller the draft lets in but a Cilium deny refuses is not counted among the callers the draft lets in, and is counted without the deny",
      actual: () => [policyEffect(withCilium(cartOpen(), refuseLegacy), cart, legacyClientIn, null, null).callers, policyEffect(cartOpen(), cart, legacyClientIn, null, null).callers],
      expected: [
        { every: 9, only: [] },
        { every: 9, only: ['legacy / client'] },
      ],
    },
    {
      // A Cilium policy already restricts the side, so the draft only adds to what it lets in and refuses none.
      name: 'a workload a Cilium policy already restricts the callers of lists the callers it would refuse, and one nothing restricts counts them',
      actual: () => [policyEffect(withCilium(cartOpen(), cartIn), cart, legacyClientIn, null, null).callers, policyEffect(cartOpen(), cart, legacyClientIn, null, null).callers],
      expected: [[], { every: 9, only: ['legacy / client'] }],
    },
    {
      // client's own egress rule holds a field netatlas does not know, so whether client may reach cart rests on it.
      name: 'a caller the draft lets in whose own egress rests on a rule netatlas does not evaluate is one it cannot tell about, and a caller without that field is let in',
      actual: () =>
        [{ toEndpoints: [app('cart')], toFoo: [] }, { toEndpoints: [app('cart')] }].map((entry) => {
          const { callers, cannotTell } = policyEffect(withCilium(cartOpen(), clientOut(entry)), cart, shopClientIn, null, null);
          return { callers, cannotTell };
        }),
      expected: [
        { callers: { every: 9, only: [] }, cannotTell: ['shop / client'] },
        { callers: { every: 9, only: ['shop / client'] }, cannotTell: [] },
      ],
    },
    {
      name: 'a workload a Cilium policy selects says that Cilium policies add up with the draft, and one in a cluster without Cilium does not',
      actual: () => [policyEffect(withCilium(CILIUM, cartIn), cart, legacyClientIn, null, null).ciliumAddsUp, policyEffect(SHOP, cart, legacyClientIn, null, null).ciliumAddsUp],
      expected: [true, false],
    },
    {
      name: 'what the page says where Cilium policies select the workload too, and above the callers and destinations it cannot tell about',
      actual: () => [CILIUM_ADDS_UP, CANNOT_TELL_HEADING],
      expected: [
        "Cilium policies select this workload too. Their allows add up with this policy's, and a Cilium deny rule refuses a call whatever this policy allows.",
        'netatlas cannot tell what changes for these, because a rule it does not evaluate decides them:',
      ],
    },
    {
      // A person must still find the policies that select the workload when Cilium enforces none of them.
      name: 'a cluster where Cilium enforces nothing or only audits still names the policies that select the workload, and says they are not enforced',
      actual: () =>
        [withSettings(CILIUM, { mode: 'never' }), withSettings(CILIUM, { audit: true }), CILIUM, SHOP].map((r) => {
          const { selectedBy, notEnforced } = policyEffect(r, cart, legacyClientIn, null, null);
          return { selectedBy, notEnforced };
        }),
      expected: [
        { selectedBy: [{ kind: 'NetworkPolicy', namespace: 'shop', name: 'cart-allow' }], notEnforced: "Not enforced: Cilium's policy enforcement mode is never." },
        { selectedBy: [{ kind: 'NetworkPolicy', namespace: 'shop', name: 'cart-allow' }], notEnforced: 'Not enforced: Cilium is in audit mode.' },
        { selectedBy: [{ kind: 'NetworkPolicy', namespace: 'shop', name: 'cart-allow' }], notEnforced: null },
        { selectedBy: [{ kind: 'NetworkPolicy', namespace: 'shop', name: 'cart-allow' }], notEnforced: null },
      ],
    },
    {
      // A Cilium policy netatlas may not read could already restrict cart or refuse any caller, so nothing is worked out:
      // the answer is the one for unread NetworkPolicies, with the line for the kind it may not read. With every kind read,
      // the draft lets legacy's client in among callers that may all call cart now.
      name: 'where the role may not list one Cilium kind, nothing is worked out and the line names that kind, and with both read the callers are counted',
      actual: () =>
        [...(['ciliumnetworkpolicies', 'ciliumclusterwidenetworkpolicies'] as const).map((kind) => ({ ...cartOpen(), readErrors: [{ kind, reason: 'forbidden' as const }] })), cartOpen()].map((r) => {
          const { callers, cannotRead } = policyEffect(r, cart, legacyClientIn, null, null);
          return { callers, cannotRead };
        }),
      expected: [
        { callers: [], cannotRead: "Cannot read CiliumNetworkPolicies: netatlas's role does not allow it." },
        { callers: [], cannotRead: "Cannot read CiliumClusterwideNetworkPolicies: netatlas's role does not allow it." },
        { callers: { every: 9, only: ['legacy / client'] }, cannotRead: null },
      ],
    },
    {
      // The whole answer, as for unread NetworkPolicies: every list empty, the enforcer read from the DaemonSets.
      name: 'where the role may not list CiliumClusterwideNetworkPolicies, the whole answer is the one for a kind it may not read',
      actual: () => policyEffect({ ...withCilium(cartOpen(), cartIn), ciliumPolicies: [], readErrors: [{ kind: 'ciliumclusterwidenetworkpolicies', reason: 'forbidden' }] }, cart, legacyClientIn, null, null),
      expected: { ...NOTHING_READ, cannotRead: "Cannot read CiliumClusterwideNetworkPolicies: netatlas's role does not allow it." },
    },
  ]);
});

const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe('each list shows ten entries', () => {
  rows([
    { name: 'twelve: the first ten, and 2 more', actual: () => firstTen(upTo(12)), expected: { shown: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], more: 'and 2 more' } },
    { name: 'eleven: the first ten, and 1 more', actual: () => firstTen(upTo(11)), expected: { shown: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], more: 'and 1 more' } },
    { name: 'ten: all of them, and nothing more', actual: () => firstTen(upTo(10)), expected: { shown: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], more: null } },
    { name: 'none: nothing', actual: () => firstTen([]), expected: { shown: [], more: null } },
  ]);
});
