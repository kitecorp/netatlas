import { describe, expect, it } from 'vitest';
import { compareText } from './classes';
import { ccnp, CILIUM, cnp, validated, withCilium, withNodeAgent, withSettings } from './fixtures/cilium';
import { withLabel, withStatus } from './fixtures/findings';
import {
  CLIENT_TO_SERVER_ON_8078,
  complete,
  dataOf,
  INIT_RECORDS,
  initResources,
  MESH_RECORDS,
  meshed,
  meshResources,
  podOf,
  RECORDS,
  replacing,
  SERVER_ALLOW,
  SERVER_CANARY,
  TRAFFIC_RECORDS,
  trafficResources,
  withAppContainers,
  withInitContainers,
  without,
  withoutPods,
  withPods,
  withSpec,
} from './fixtures/observed';
import {
  app,
  authorizationPolicy,
  endpointSlice,
  gateway,
  legacyOf,
  networkPolicy,
  RECOMMENDER_AT_SERVICE,
  REQUIRE_WAYPOINT,
  WAYPOINT_SHOP,
  withEndpointSlices,
  withGateways,
  withPolicies,
  withServices,
} from './fixtures/shop';
import { evaluateAuthorizationPolicies } from './istio';
import { networkEvaluator } from './network';
import { clusterGraph, defaultHidden, type DetailLine } from './graph';
import {
  ALLOWED_NOT_SEEN_ONLY_COMPLETE,
  earlierText,
  emptyCallsText,
  initWithoutRecordSentence,
  judgeObserved,
  learningContainers,
  NO_RECORD,
  NONE_SEEN,
  notRecordedSentence,
  observedModel,
  outsideText,
  SIDECAR_WITHOUT_RECORD,
  stateSentence,
  WINDOW_LINE,
  type ObservedLine,
  type OutsideDestination,
} from './observed';
import { connectionsData, readProfile, unreadableProfile } from './profiles';
import type { CiliumEgressRule, CiliumIngressRule, CiliumPolicyObject, ClusterResources } from './types';

const client = 'traffic/Deployment/client';
const server = 'traffic/Deployment/server';
const canary = 'traffic/Deployment/server-canary';
const late = 'traffic/Deployment/late';
const recommender = 'shop/Deployment/recommender';
const meshClient = 'mesh/Deployment/client';
const meshServer = 'mesh/Deployment/server';
const starter = 'init/Deployment/starter';

/** The model of `r` with these records, with the namespaces hidden that the map hides until someone shows them. */
const modelOf = (r: ClusterResources, records: readonly unknown[], hidden: ReadonlySet<string> = defaultHidden(r)) => observedModel(r, clusterGraph(r), dataOf(records), hidden);

/** A panel's lines as the peer and the ports the panel writes for each; null stays null. */
const pairs = (lines: readonly DetailLine[] | null | undefined) => (lines === null ? null : lines?.map((l) => [l.peer, l.label]));
/** The same pairs in text order, for a list whose order no row here is about. */
const pairsInOrder = (lines: readonly DetailLine[] | undefined) => pairs(lines)?.toSorted((a, b) => compareText(a.join(' '), b.join(' ')));
/** The lines by their ends, protocol and port: the order of the lines is not what any row here is about. */
const inOrder = (lines: readonly ObservedLine[]) => lines.toSorted((a, b) => compareText(a.from, b.from) || compareText(a.to, b.to) || compareText(a.protocol, b.protocol) || a.port - b.port);
const outsideInOrder = (list: readonly OutsideDestination[]) => list.toSorted((a, b) => compareText(a.address, b.address) || compareText(a.protocol, b.protocol) || a.port - b.port);

interface Row {
  readonly name: string;
  readonly actual: () => unknown;
  readonly expected: unknown;
}

// Rows named by whole sentences run as a loop, so Vitest does not cut their titles short.
const rows = (list: readonly Row[]) => {
  for (const { name, actual, expected } of list) it(name, () => expect(actual()).toStrictEqual(expected));
};

/**
 * The lines run 3's records draw: each call once, though client and its callee both record it, and none to kube-dns,
 * whose namespace the map hides. Kubescape saw client call the outside address on two ports.
 */
const LINES: readonly ObservedLine[] = [
  { from: client, to: 'outside', protocol: 'TCP', port: 8078, mark: 'uncovered', oneOf: 1 },
  { from: client, to: 'outside', protocol: 'TCP', port: 8080, mark: 'uncovered', oneOf: 1 },
  // No policy restricts client's calls out or recommender's calls in.
  { from: client, to: recommender, protocol: 'TCP', port: 8080, mark: 'uncovered', oneOf: 1 },
  // server-allow lets client in on TCP 8080.
  { from: client, to: server, protocol: 'TCP', port: 8080, mark: 'allowed', oneOf: 1 },
];

/** What client called, in the model's order: its own namespace, then the others, then the outside, Kubernetes DNS last. */
const CLIENT_CALLS = [
  ['traffic / server', 'TCP 8080'],
  ['shop / recommender', 'TCP 8080'],
  ['172.18.0.3', 'TCP 8078'],
  ['outside-http.example (172.18.0.3)', 'TCP 8080'],
  ['Kubernetes DNS', 'UDP 53'],
];

/** client's outside destinations: the address by the name it looked up on TCP 8080, and by its address alone on TCP 8078. */
const OUTSIDE = [
  { address: '172.18.0.3', protocol: 'TCP', port: 8078, names: [], callers: [{ id: client, learning: false }] },
  { address: '172.18.0.3', protocol: 'TCP', port: 8080, names: ['outside-http.example.'], callers: [{ id: client, learning: false }] },
];

/** mesh/client's lines as their callee and port: its sidecar holds them, its app containers only their name lookups. */
const MESH_CLIENT_LINES = [
  [meshServer, 'TCP', 8080],
  ['outside', 'TCP', 8078],
  [recommender, 'TCP', 8080],
];
const MESH_CLIENT_CALLS = [
  ['mesh / server', 'TCP 8080'],
  ['shop / recommender', 'TCP 8080'],
  ['172.18.0.3', 'TCP 8078'],
  ['Kubernetes DNS', 'UDP 53'],
];
// No record of the meshed client holds its call by name on TCP 8080 (why was not measured).
const MESH_OUTSIDE = [{ address: '172.18.0.3', protocol: 'TCP', port: 8078, names: [], callers: [{ id: meshClient, learning: false }] }];

const meshClientLines = (lines: readonly ObservedLine[]) => inOrder(lines.filter((l) => l.from === meshClient)).map((l) => [l.to, l.protocol, l.port]);
/** The Istio containers of a workload that have a record, each with the traffic of its own the model lists apart. */
const istioPart = (m: ReturnType<typeof observedModel>, id: string) => m.workloads.get(id)?.istio.map((i) => ({ container: i.container, calls: pairsInOrder(i.calls) }));

describe('the join', () => {
  // Kubescape writes the workload's kind capitalised; a record written lower case is about the same workload.
  rows(
    ['Deployment', 'deployment'].map((kind) => ({
      name: `a record whose workload-kind is ${kind} joins traffic/Deployment/client`,
      actual: () => {
        const relabelled = TRAFFIC_RECORDS.map((x) => (x.metadata.labels['kubescape.io/workload-name'] === 'client' ? withLabel(x, 'kubescape.io/workload-kind', kind) : x));
        return pairs(modelOf(trafficResources(), relabelled).workloads.get(client)?.itCalled);
      },
      expected: CLIENT_CALLS,
    })),
  );
});

describe('the running version', () => {
  rows([
    {
      name: "the pods of 7bd77d9764 leave out run 1's record of c674bbff4",
      actual: () => {
        const w = modelOf(trafficResources({ client: '7bd77d9764' }), TRAFFIC_RECORDS).workloads.get(client);
        return { earlierRecords: w?.earlierRecords, state: w?.state, text: earlierText(w?.earlierRecords ?? 0) };
      },
      expected: { earlierRecords: 1, state: { kind: 'started-late' }, text: '1 record from an earlier version of this workload is left out.' },
    },
    {
      name: "the pods of c674bbff4, holding only outside-http, leave out run 3's four records",
      actual: () => {
        const r = withPods(trafficResources({ client: 'c674bbff4' }), client, (p) => withAppContainers(p, ['outside-http']));
        const w = modelOf(r, TRAFFIC_RECORDS).workloads.get(client);
        return { earlierRecords: w?.earlierRecords, state: w?.state };
      },
      expected: { earlierRecords: 4, state: { kind: 'complete' } },
    },
    {
      // Run 1's record is of c674bbff4, which no pod runs now: unreadable, it is still an earlier record, and it says
      // nothing of the running version's outside-http, whose record of 7bd77d9764 is read.
      name: "run 1's record netatlas could not read is an earlier record, and leaves the running version as it was",
      actual: () => {
        const r = trafficResources();
        const reads = [...without(TRAFFIC_RECORDS, RECORDS.clientRun1).map(readProfile), unreadableProfile(RECORDS.clientRun1, 'too large to read')];
        const w = observedModel(r, clusterGraph(r), connectionsData(reads, { bytes: 0, ms: 0 }), defaultHidden(r)).workloads.get(client);
        return { earlierRecords: w?.earlierRecords, state: w?.state };
      },
      expected: { earlierRecords: 1, state: { kind: 'started-late' } },
    },
    {
      // A rollout half done: the pods of c674bbff4 have run 1's complete record of outside-http, and the pods of
      // ffffffffff, which run outside-http too, have none yet, so what they call is in no record.
      name: 'a running version whose container has no record yet keeps the workload from complete',
      actual: () => {
        const r = withPods(trafficResources({ client: 'c674bbff4' }), client, (p) => withAppContainers(p, ['outside-http']));
        const rollingOut = { ...r, pods: [...r.pods, podOf({ namespace: 'traffic', name: 'client', hash: 'ffffffffff', labels: { app: 'client' }, containers: ['outside-http'] })] };
        const w = modelOf(rollingOut, TRAFFIC_RECORDS).workloads.get(client);
        return { earlierRecords: w?.earlierRecords, state: w?.state };
      },
      expected: { earlierRecords: 4, state: { kind: 'not-recorded', containers: [{ container: 'outside-http', word: null }] } },
    },
  ]);
});

describe('the states', () => {
  rows([
    {
      // server's record was created at 11:32:22 with a learning period of 2m.
      name: 'a record Kubescape still learns is still-learning until its start plus its learning period',
      actual: () => modelOf(trafficResources(), replacing(TRAFFIC_RECORDS, RECORDS.server, withStatus(RECORDS.server, 'ready'))).workloads.get(server)?.state,
      expected: { kind: 'still-learning', until: '2026-11-29T11:34:22.000Z' },
    },
    {
      name: "run 3's client, whose containers ran before Kubescape started, started late",
      actual: () => {
        const w = modelOf(trafficResources(), TRAFFIC_RECORDS).workloads.get(client);
        return { state: w?.state, sentence: w && stateSentence(w) };
      },
      expected: {
        state: { kind: 'started-late' },
        sentence: 'Kubescape started watching after these containers were already running: a connection opened before then and kept open is not here.',
      },
    },
    {
      name: 'late, which Kubescape watched from its start and which called nothing while it learned, is complete',
      actual: () => {
        const w = modelOf(trafficResources({ late: '66dbd65747' }), TRAFFIC_RECORDS).workloads.get(late);
        return { state: w?.state, itCalled: pairs(w?.itCalled), empty: NONE_SEEN, window: w?.window, sentence: w && stateSentence(w), windowLine: WINDOW_LINE(w?.window ?? '') };
      },
      expected: {
        state: { kind: 'complete' },
        itCalled: [],
        empty: 'None seen while Kubescape learned.',
        window: '5m',
        sentence: 'Kubescape watched these containers from their start for 5m.',
        windowLine:
          "Kubescape records a call when a connection opens, and only while it learns a container: 5m from the container's start. A call missing here may still happen: made less often, made after that, or over a connection that was already open when Kubescape started watching.",
      },
    },
    {
      name: 'a container with no record makes the workload not-recorded',
      actual: () => {
        const r = withPods(trafficResources(), client, (p) => withAppContainers(p, ['to-server', 'recommender', 'outside-http', 'outside-tcp', 'extra']));
        const state = modelOf(r, TRAFFIC_RECORDS).workloads.get(client)?.state;
        return { state, sentences: state?.kind === 'not-recorded' ? state.containers.map(notRecordedSentence) : state };
      },
      expected: { state: { kind: 'not-recorded', containers: [{ container: 'extra', word: null }] }, sentences: ['Kubescape has no record of extra.'] },
    },
    {
      name: 'a record that reached its size limit makes the workload not-recorded, in the words of the board',
      actual: () => {
        const state = modelOf(trafficResources(), replacing(TRAFFIC_RECORDS, RECORDS.late, withStatus(RECORDS.late, 'too-large'))).workloads.get(late)?.state;
        return state?.kind === 'not-recorded' ? { kind: state.kind, sentences: state.containers.map(notRecordedSentence) } : state;
      },
      expected: { kind: 'not-recorded', sentences: ['Kubescape did not record app: Kubescape stopped recording: the record reached its size limit.'] },
    },
    {
      // Kubescape wrote this record; netatlas could not read it, which is not the same as no record.
      name: 'a record netatlas could not read makes the workload not-recorded, with a sentence of its own',
      actual: () => {
        const reads = [
          ...without(TRAFFIC_RECORDS, RECORDS.clientOutsideHttp).map(readProfile),
          unreadableProfile(RECORDS.clientOutsideHttpListed, 'too large to read'),
        ];
        const r = trafficResources();
        const state = observedModel(r, clusterGraph(r), connectionsData(reads, { bytes: 0, ms: 0 }), defaultHidden(r)).workloads.get(client)?.state;
        return state?.kind === 'not-recorded' ? { kind: state.kind, sentences: state.containers.map(notRecordedSentence) } : state;
      },
      expected: { kind: 'not-recorded', sentences: ["Kubescape's record of outside-http is too large to read."] },
    },
    {
      // A GET that storage answers with the spec emptied, as a plain list does, holds no connection: it is no record with
      // no calls, it is one netatlas cannot read.
      name: 'a GET answered with its spec emptied makes the workload not-recorded, and says why',
      actual: () => {
        const reads = [...without(TRAFFIC_RECORDS, RECORDS.clientOutsideHttp).map(readProfile), readProfile(RECORDS.clientOutsideHttpListed)];
        const r = trafficResources();
        const state = observedModel(r, clusterGraph(r), connectionsData(reads, { bytes: 0, ms: 0 }), defaultHidden(r)).workloads.get(client)?.state;
        return state?.kind === 'not-recorded' ? { kind: state.kind, sentences: state.containers.map(notRecordedSentence) } : state;
      },
      expected: {
        kind: 'not-recorded',
        sentences: ["netatlas cannot read Kubescape's record of outside-http: Kubescape's storage answered it with its spec emptied, as a plain list does."],
      },
    },
    {
      name: 'a workload with no record at all has no record',
      actual: () => ({
        state: modelOf(trafficResources(), without(TRAFFIC_RECORDS, RECORDS.clientToServer, RECORDS.clientRecommender, RECORDS.clientOutsideHttp, RECORDS.clientOutsideTcp, RECORDS.clientRun1)).workloads.get(client)?.state,
        text: NO_RECORD,
      }),
      expected: {
        state: { kind: 'no-record' },
        text: 'Kubescape has no record of this workload. It records a container a few minutes after it sees it start, and skips the workloads it is told to ignore.',
      },
    },
  ]);
});

// A workload Kubescape has no record of shows only what the records of other workloads say of it, so an empty list there
// says nothing of what Kubescape learned.
it.each<[string, Parameters<typeof emptyCallsText>[0], string]>([
  ['a complete record', { kind: 'complete' }, 'None seen while Kubescape learned.'],
  ['a record that started late', { kind: 'started-late' }, 'None seen while Kubescape learned.'],
  ['no record', { kind: 'no-record' }, "None in other workloads' records."],
])('what an empty list of calls says %#: %s', (_name, state, expected) => expect(emptyCallsText(state)).toBe(expected));

// Kubescape gives loaded counts only for a container it learned from its start, so only such a container still learning
// will get them: one it started watching late never does.
describe('the containers still learning from their start', () => {
  rows([
    {
      name: 'a container learning from its start, and one learning that started late',
      actual: () => {
        const records = replacing(
          replacing(TRAFFIC_RECORDS, RECORDS.clientToServer, complete(withStatus(RECORDS.clientToServer, 'ready'))),
          RECORDS.clientOutsideTcp,
          withStatus(RECORDS.clientOutsideTcp, 'ready'),
        );
        const r = trafficResources();
        return learningContainers(r, clusterGraph(r), dataOf(records));
      },
      expected: new Map([[client, new Set(['to-server'])]]),
    },
    {
      // Kubescape writes initializing before its first save of the profile, and it is learning then as with ready.
      name: 'a container Kubescape has just started to learn from its start',
      actual: () => {
        const records = replacing(TRAFFIC_RECORDS, RECORDS.server, complete(withStatus(RECORDS.server, 'initializing')));
        const r = trafficResources();
        return learningContainers(r, clusterGraph(r), dataOf(records));
      },
      expected: new Map([[server, new Set(['server'])]]),
    },
    {
      name: 'no connections read',
      actual: () => learningContainers(trafficResources(), clusterGraph(trafficResources()), undefined),
      expected: new Map(),
    },
  ]);
});

describe('records netatlas could not read that name no workload it shows', () => {
  /** The model of run 3's records with late's that are given read in place of theirs, while late runs no pod. */
  const lateGone = (lateReads: readonly ReturnType<typeof unreadableProfile>[]) => {
    const r = withoutPods(trafficResources(), late);
    const reads = [...without(TRAFFIC_RECORDS, RECORDS.late, RECORDS.lateOther).map(readProfile), ...lateReads];
    return observedModel(r, clusterGraph(r), connectionsData(reads, { bytes: 0, ms: 0 }), defaultHidden(r)).unshownUnreadable;
  };

  rows([
    {
      name: 'one, named in a line above the records',
      actual: () => lateGone([unreadableProfile(RECORDS.late, 'too large to read')]),
      expected: '1 record netatlas could not read names no workload it shows.',
    },
    {
      name: 'two, named in a line above the records',
      actual: () => lateGone([unreadableProfile(RECORDS.late, 'too large to read'), unreadableProfile(RECORDS.lateOther, 'too large to read')]),
      expected: '2 records netatlas could not read name no workload it shows.',
    },
    {
      // Its workload's panel names it, so the line above the records does not.
      name: "none, when the only one netatlas could not read is on a running workload's container",
      actual: () => {
        const r = trafficResources();
        const reads = [...without(TRAFFIC_RECORDS, RECORDS.clientOutsideHttp).map(readProfile), unreadableProfile(RECORDS.clientOutsideHttpListed, 'too large to read')];
        return observedModel(r, clusterGraph(r), connectionsData(reads, { bytes: 0, ms: 0 }), defaultHidden(r)).unshownUnreadable;
      },
      expected: null,
    },
  ]);
});

describe('an init container with no profile', () => {
  rows([
    {
      name: "client's init container fetch-config, which has no record, is named apart",
      actual: () => {
        const w = modelOf(withPods(trafficResources(), client, (p) => withInitContainers(p, ['fetch-config'])), TRAFFIC_RECORDS).workloads.get(client);
        return { state: w?.state, initWithoutRecord: w?.initWithoutRecord, sentences: w?.initWithoutRecord.map(initWithoutRecordSentence) };
      },
      expected: {
        state: { kind: 'started-late' },
        initWithoutRecord: ['fetch-config'],
        sentences: ['Kubescape has no record of the init container fetch-config: it finished before Kubescape started watching, or ran too briefly.'],
      },
    },
    {
      // An init container of the workload's own with no current record counts as a partial one.
      name: "a real init container with no record: starter's restarted pod, its app watched from its start, started late",
      actual: () => {
        const w = modelOf(initResources('9c6c4c578'), INIT_RECORDS).workloads.get(starter);
        return { state: w?.state, initWithoutRecord: w?.initWithoutRecord };
      },
      expected: { state: { kind: 'started-late' }, initWithoutRecord: ['fetch-config'] },
    },
  ]);
});

// In a meshed pod the sidecar holds the calls out, the callee's own container the calls in, and the
// sidecar's own traffic is listed apart.
describe("Istio's containers", () => {
  /** mesh/client's sidecar record with two more calls out: to istiod for its configuration, and to its own admin port. */
  const proxyWithIstiodAndLoopback = withSpec(RECORDS.meshClientProxy, {
    egress: [
      ...RECORDS.meshClientProxy.spec.egress,
      {
        identifier: 'to-istiod',
        type: 'internal',
        dns: '',
        dnsNames: null,
        ports: [{ name: 'TCP-15012', protocol: 'TCP', port: 15012 }],
        podSelector: { matchLabels: { app: 'istiod', istio: 'pilot' } },
        namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'istio-system' } },
        ipAddress: '',
      },
      { identifier: 'to-loopback', type: 'external', dns: '', dnsNames: null, ports: [{ name: 'TCP-15000', protocol: 'TCP', port: 15000 }], podSelector: null, namespaceSelector: null, ipAddress: '127.0.0.1' },
    ],
  });
  const appContainers = [RECORDS.meshClientToServer, RECORDS.meshClientRecommender, RECORDS.meshClientOutsideHttp, RECORDS.meshClientOutsideTcp];

  rows([
    {
      name: "a meshed caller's calls are its sidecar's, and its name lookups its app containers'",
      actual: () => {
        const m = modelOf(meshResources(), MESH_RECORDS);
        return { lines: meshClientLines(m.lines), itCalled: pairs(m.workloads.get(meshClient)?.itCalled), outside: outsideInOrder(m.outside) };
      },
      expected: { lines: MESH_CLIENT_LINES, itCalled: MESH_CLIENT_CALLS, outside: MESH_OUTSIDE },
    },
    {
      // Its own pod on 15001 is the app containers' calls arriving at the sidecar, and 10.244.0.1 reaches its health port on 15021.
      name: "a sidecar's own traffic is listed apart, and is no call into the workload",
      actual: () => {
        const m = modelOf(meshResources(), MESH_RECORDS);
        const w = m.workloads.get(meshClient);
        return {
          istio: istioPart(m, meshClient),
          calledIt: pairs(w?.calledIt),
          calledFromOutside: pairs(w?.calledFromOutside),
          linesIn: m.lines.filter((l) => l.to === meshClient),
        };
      },
      expected: {
        istio: [{ container: 'istio-proxy', calls: [['10.244.0.1', 'TCP 15021'], ['mesh / client', 'TCP 15001']] }],
        calledIt: [],
        calledFromOutside: [],
        linesIn: [],
      },
    },
    {
      // server's own container records client and Istio's inbound source 127.0.0.6, a loopback address; its sidecar
      // records only its own pod, which it forwards to, and the health port.
      name: "a meshed callee's callers are its own container's",
      actual: () => {
        const m = modelOf(meshResources(), MESH_RECORDS);
        const w = m.workloads.get(meshServer);
        return {
          calledIt: pairs(w?.calledIt),
          calledFromOutside: pairs(w?.calledFromOutside),
          lines: m.lines.filter((l) => l.from === meshClient && l.to === meshServer).map((l) => [l.protocol, l.port]),
          istio: istioPart(m, meshServer),
        };
      },
      expected: {
        calledIt: [['mesh / client', 'TCP 8080']],
        calledFromOutside: [],
        lines: [['TCP', 8080]],
        istio: [{ container: 'istio-proxy', calls: [['10.244.0.1', 'TCP 15021'], ['mesh / server', 'TCP 8080']] }],
      },
    },
    {
      name: 'istiod and a loopback address are not calls',
      actual: () => {
        const records = replacing(MESH_RECORDS, RECORDS.meshClientProxy, proxyWithIstiodAndLoopback);
        const m = modelOf(meshResources(), records);
        return {
          lines: meshClientLines(m.lines),
          itCalled: pairs(m.workloads.get(meshClient)?.itCalled),
          outside: outsideInOrder(m.outside),
          istio: istioPart(m, meshClient),
        };
      },
      expected: {
        lines: MESH_CLIENT_LINES,
        itCalled: MESH_CLIENT_CALLS,
        outside: MESH_OUTSIDE,
        istio: [
          {
            container: 'istio-proxy',
            calls: [
              ['10.244.0.1', 'TCP 15021'],
              ['127.0.0.1', 'TCP 15000'],
              ['istio-system / istiod', 'TCP 15012'],
              ['mesh / client', 'TCP 15001'],
            ],
          },
        ],
      },
    },
  ]);

  // istio-proxy holds the workload's calls, so its record counts as the workload's own containers' records do. A sidecar
  // with no record counts as a partial one, as an init container of the workload's own with no record does: atlas-b's
  // meshed pods have records Kubescape made while they ran outside the mesh, and none of their sidecar. istio-init and
  // istio-validation run before Kubescape can watch them and never count.
  const stateOf = (r: ClusterResources, records: readonly unknown[]) => {
    const w = modelOf(r, records).workloads.get(meshClient);
    return { state: w?.state, sidecarWithoutRecord: w?.sidecarWithoutRecord, initWithoutRecord: w?.initWithoutRecord };
  };
  const appContainersComplete = appContainers.reduce<readonly unknown[]>((records, x) => replacing(records, x, complete(x)), MESH_RECORDS);
  rows([
    {
      name: 'mesh/client as recorded started late',
      actual: () => stateOf(meshResources(), MESH_RECORDS),
      expected: { state: { kind: 'started-late' }, sidecarWithoutRecord: false, initWithoutRecord: [] },
    },
    {
      name: "the sidecar's partial record counts though the app containers' are complete",
      actual: () => stateOf(meshResources(), appContainersComplete),
      expected: { state: { kind: 'started-late' }, sidecarWithoutRecord: false, initWithoutRecord: [] },
    },
    {
      name: "a sidecar with no record counts as a partial one, though the app containers' are complete, and its Istio part says so",
      actual: () => {
        const w = modelOf(meshResources(), without(appContainersComplete, RECORDS.meshClientProxy)).workloads.get(meshClient);
        return { state: w?.state, sidecarWithoutRecord: w?.sidecarWithoutRecord, initWithoutRecord: w?.initWithoutRecord, istio: w?.istio };
      },
      expected: {
        state: { kind: 'started-late' },
        sidecarWithoutRecord: true,
        initWithoutRecord: [],
        istio: [{ container: 'istio-proxy', state: 'not recorded', calls: [] }],
      },
    },
    {
      name: 'istio-init and istio-validation with no record count for nothing',
      actual: () => stateOf(withPods(meshResources(), meshClient, (p) => withInitContainers(p, ['istio-init', 'istio-validation'])), MESH_RECORDS),
      expected: { state: { kind: 'started-late' }, sidecarWithoutRecord: false, initWithoutRecord: [] },
    },
    {
      // atlas-b's client runs istio-init and istio-proxy as init containers; its records are run 3's, made outside the mesh.
      name: "atlas-b's client: in the mesh, with records made outside it",
      actual: () => {
        const m = modelOf(withPods(trafficResources(), client, (p) => withInitContainers(meshed(p), ['istio-init'])), TRAFFIC_RECORDS);
        const w = m.workloads.get(client);
        return { state: w?.state, sidecarWithoutRecord: w?.sidecarWithoutRecord, lines: inOrder(m.lines), itCalled: pairs(w?.itCalled), outside: outsideInOrder(m.outside) };
      },
      expected: { state: { kind: 'started-late' }, sidecarWithoutRecord: true, lines: LINES, itCalled: CLIENT_CALLS, outside: OUTSIDE },
    },
    {
      name: 'the sentence for a sidecar with no record',
      actual: () => SIDECAR_WITHOUT_RECORD,
      expected: "Kubescape has no record of the sidecar istio-proxy. In a mesh the sidecar makes the workload's calls, so calls may be missing here.",
    },
  ]);
});

describe('peers', () => {
  /** client's to-server record with one more call out: to client's own pods, on TCP 9090. */
  const toOwnPods = withSpec(RECORDS.clientToServer, {
    egress: [
      ...RECORDS.clientToServer.spec.egress,
      { identifier: 'to-own-pods', type: 'internal', dns: '', dnsNames: null, ports: [{ name: 'TCP-9090', protocol: 'TCP', port: 9090 }], podSelector: { matchLabels: { app: 'client' } }, namespaceSelector: null, ipAddress: '' },
    ],
  });

  rows([
    {
      name: "run 3's lines, each call drawn once though both of its ends record it",
      actual: () => inOrder(modelOf(trafficResources(), TRAFFIC_RECORDS).lines),
      expected: LINES,
    },
    {
      name: 'what client called, its own namespace first and Kubernetes DNS last, and who called server and recommender',
      actual: () => {
        const { workloads } = modelOf(trafficResources(), TRAFFIC_RECORDS);
        return { client: pairs(workloads.get(client)?.itCalled), server: pairs(workloads.get(server)?.calledIt), recommender: pairs(workloads.get(recommender)?.calledIt) };
      },
      expected: { client: CLIENT_CALLS, server: [['traffic / client', 'TCP 8080']], recommender: [['traffic / client', 'TCP 8080']] },
    },
    {
      // server-allow selects the canary's pods too, so it lets client in on TCP 8080 there as well.
      name: 'a selector two running workloads match draws a line to each, one of 2',
      actual: () => {
        const r = trafficResources();
        const m = modelOf({ ...r, pods: [...r.pods, SERVER_CANARY] }, TRAFFIC_RECORDS);
        return { lines: inOrder(m.lines.filter((l) => l.to === server || l.to === canary)), selectors: m.workloads.get(client)?.selectors };
      },
      expected: {
        lines: [
          { from: client, to: server, protocol: 'TCP', port: 8080, mark: 'allowed', oneOf: 2 },
          { from: client, to: canary, protocol: 'TCP', port: 8080, mark: 'allowed', oneOf: 2 },
        ],
        selectors: ['2 running workloads have these labels, traffic / server and traffic / server-canary'],
      },
    },
    {
      name: 'a selector no running workload matches draws no line',
      actual: () => {
        const m = modelOf(withoutPods(trafficResources(), server), TRAFFIC_RECORDS);
        return { lines: inOrder(m.lines.filter((l) => l.from === client)), selectors: m.workloads.get(client)?.selectors };
      },
      expected: {
        lines: LINES.filter((l) => l.to !== server),
        selectors: ['pods labelled app=server in traffic: no running workload has these labels'],
      },
    },
    {
      name: 'a call to a namespace the map hides draws no line, and the panel says the peer is hidden',
      actual: () => {
        const r = trafficResources();
        const m = modelOf(r, TRAFFIC_RECORDS, new Set([...defaultHidden(r), 'traffic']));
        const line = m.workloads.get(client)?.itCalled.find((l) => l.peer === 'traffic / server');
        return { lines: m.lines, toServer: line && [line.peer, line.label, line.note] };
      },
      expected: { lines: [], toServer: ['traffic / server', 'TCP 8080', 'hidden on the map'] },
    },
    {
      // A workload's replicas calling each other: the map draws no line from a box to itself, and the call is still
      // in client's panel, as a call out and as a call in.
      name: 'a call from client to its own pods draws no line, and its panel lists the call both ways',
      actual: () => {
        const m = modelOf(trafficResources(), replacing(TRAFFIC_RECORDS, RECORDS.clientToServer, toOwnPods));
        const w = m.workloads.get(client);
        return { lines: inOrder(m.lines), itCalled: pairs(w?.itCalled), calledIt: pairs(w?.calledIt) };
      },
      expected: { lines: LINES, itCalled: [['traffic / client', 'TCP 9090'], ...CLIENT_CALLS], calledIt: [['traffic / client', 'TCP 9090']] },
    },
  ]);
});

describe('outside', () => {
  rows([
    {
      // Kubescape names an outside address by the name it saw looked up for it on that port only.
      name: "client's outside destinations, the one on TCP 8078 told the name Kubescape saw on another port",
      actual: () => {
        const outside = outsideInOrder(modelOf(trafficResources(), TRAFFIC_RECORDS).outside);
        return { outside, texts: outside.map(outsideText) };
      },
      expected: { outside: OUTSIDE, texts: ['172.18.0.3, TCP 8078', 'outside-http.example (172.18.0.3), TCP 8080'] },
    },
  ]);
});

describe('called from outside', () => {
  const outsideEntry = RECORDS.clientOutsideHttp.spec.egress.find((n) => n.type === 'external');

  rows([
    {
      // Ingress from outside the cluster is listed in the panel only: it draws no line and is no outside destination.
      name: "a call into server from an address outside the cluster is listed in server's panel only",
      actual: () => {
        const records = replacing(TRAFFIC_RECORDS, RECORDS.server, withSpec(RECORDS.server, { ingress: [...RECORDS.server.spec.ingress, outsideEntry] }));
        const m = modelOf(trafficResources(), records);
        return { calledFromOutside: pairs(m.workloads.get(server)?.calledFromOutside), lines: inOrder(m.lines), outside: outsideInOrder(m.outside) };
      },
      expected: { calledFromOutside: [['outside-http.example (172.18.0.3)', 'TCP 8080']], lines: LINES, outside: OUTSIDE },
    },
  ]);
});

describe('the marks', () => {
  // LINES pins the first two marks: client to recommender no policy covers, client to server server-allow lets in.
  const markOf = (r: ClusterResources, records: readonly unknown[], to: string, port: number) =>
    modelOf(r, records)
      .lines.filter((l) => l.from === client && l.to === to && l.port === port)
      .map((l) => l.mark);
  // netatlas does not check the ports an Istio rule names against a call, so a rule that names one cannot judge it.
  const serverPortPolicy = authorizationPolicy('traffic', 'server-port', { selector: app('server'), action: 'ALLOW', rules: [{ to: [{ operation: { ports: ['8080'] } }] }] });
  const meshedServerWithPolicy = withPolicies(withPods(trafficResources(), server, meshed), serverPortPolicy);
  // client may call the outside address on TCP 8078 only.
  const clientEgress = networkPolicy('traffic', 'client-egress', {
    podSelector: app('client'),
    policyTypes: ['Egress'],
    egress: [{ to: [{ ipBlock: { cidr: '172.18.0.3/32' } }], ports: [{ protocol: 'TCP', port: 8078 }] }],
  });

  rows([
    {
      name: 'a call on a port server-allow does not open is refused',
      actual: () => markOf(trafficResources(), replacing(TRAFFIC_RECORDS, RECORDS.clientToServer, CLIENT_TO_SERVER_ON_8078), server, 8078),
      expected: ['refused'],
    },
    {
      name: 'a call an AuthorizationPolicy decides by its port is not evaluated',
      actual: () => markOf(meshedServerWithPolicy, TRAFFIC_RECORDS, server, 8080),
      expected: ['not-evaluated'],
    },
    {
      name: 'a call to an address is judged by the egress rules for that address: allowed on the port they open',
      actual: () => markOf(withPolicies(trafficResources(), clientEgress), TRAFFIC_RECORDS, 'outside', 8078),
      expected: ['allowed'],
    },
    {
      name: 'a call to an address is judged by the egress rules for that address: refused on a port they do not open',
      actual: () => markOf(withPolicies(trafficResources(), clientEgress), TRAFFIC_RECORDS, 'outside', 8080),
      expected: ['refused'],
    },
    {
      // A NetworkPolicy names TCP, UDP or SCTP only, so a call on another protocol is read and judged not evaluated, and
      // the rest of the record stays readable: outside-tcp's call on TCP 8078 is still drawn.
      name: 'a call on another protocol is not evaluated, and the record that holds it is still read',
      actual: () => {
        const icmp = { identifier: 'icmp', type: 'external', dns: '', dnsNames: null, ports: [{ name: 'ICMP-0', protocol: 'ICMP', port: 0 }], podSelector: null, namespaceSelector: null, ipAddress: '172.18.0.3' };
        const records = replacing(TRAFFIC_RECORDS, RECORDS.clientOutsideTcp, withSpec(RECORDS.clientOutsideTcp, { egress: [...RECORDS.clientOutsideTcp.spec.egress, icmp] }));
        const m = modelOf(trafficResources(), records);
        return { state: m.workloads.get(client)?.state, outside: inOrder(m.lines.filter((l) => l.to === 'outside')).map((l) => [l.protocol, l.port, l.mark]) };
      },
      expected: {
        state: { kind: 'started-late' },
        outside: [
          ['ICMP', 0, 'not-evaluated'],
          ['TCP', 8078, 'uncovered'],
          ['TCP', 8080, 'uncovered'],
        ],
      },
    },
  ]);
});

// Kubescape does not say which address a call used, so a call from a pod in ambient mode into a workload whose Service
// uses a waypoint may have passed the waypoint or gone straight to the pods. Where the two ways in give the same verdict
// that verdict holds; where they differ the call is not evaluated. postgres's calls out and recommender's calls in are
// restricted by no NetworkPolicy, so only Istio's layer decides here.
describe('a call Kubescape saw into a workload behind a waypoint', () => {
  const judged = (r: ClusterResources, from = 'payments/Deployment/postgres') =>
    judgeObserved(r, networkEvaluator(r), evaluateAuthorizationPolicies(r), { from, to: recommender, protocol: 'TCP', port: 8080 });
  /**
   * recommender-at-service and require-waypoint, and legacy, a Service of shop with a cluster IP and no selector, on a
   * second waypoint where nothing is attached, with no EndpointSlice.
   */
  const withLegacyUnnamed = withGateways(
    withServices(withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE, REQUIRE_WAYPOINT), legacyOf('shop', { 'istio.io/use-waypoint': 'waypoint-b' })),
    gateway('shop', 'waypoint-b'),
  );
  /** The same, with an EndpointSlice of legacy that names recommender's pod. */
  const withLegacy = withEndpointSlices(withLegacyUnnamed, endpointSlice('shop', 'legacy-1', 'legacy', [['shop', 'recommender-8f6b5d4c7-z5p9k']]));
  const recommenderPostgresAndWaypoint = authorizationPolicy('shop', 'recommender-postgres-and-waypoint', {
    selector: app('recommender'),
    rules: [{ from: [{ source: { principals: ['cluster.local/ns/payments/sa/postgres', 'cluster.local/ns/shop/sa/waypoint'] } }] }],
  });
  rows([
    // Through the waypoint the policy at the Service refuses postgres; straight to the pods nothing covers the call.
    { name: 'a policy at its Service only: not evaluated', actual: () => judged(withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE)), expected: 'not-evaluated' },
    // Through the waypoint the policy at the Service refuses postgres, and straight to the pods require-waypoint does.
    { name: 'a policy at its Service, and a selector policy that admits the waypoint alone: refused both ways', actual: () => judged(withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE, REQUIRE_WAYPOINT)), expected: 'refused' },
    // The same with legacy: a call from postgres to legacy passes legacy's waypoint, where nothing refuses it, and
    // reaches recommender's pod, which legacy's EndpointSlice names, with that waypoint's identity, whose pods netatlas
    // does not see: require-waypoint may let it in, so the ways differ.
    {
      name: "the same, and a Service with no selector on a second waypoint, whose EndpointSlice names recommender's pod: not evaluated",
      actual: () => judged(withLegacy),
      expected: 'not-evaluated',
    },
    // With no EndpointSlice, legacy reaches no pod, and both ways that remain refuse postgres.
    { name: 'the same, and a Service with no selector on a second waypoint that no EndpointSlice names: refused', actual: () => judged(withLegacyUnnamed), expected: 'refused' },
    // coredns runs outside the mesh, so it never passes legacy's waypoint: whichever Service it calls, its call goes
    // straight to the pods, where require-waypoint refuses it.
    { name: 'the same, from coredns, outside the mesh: refused', actual: () => judged(withLegacy, 'kube-system/Deployment/coredns'), expected: 'refused' },
    // Straight to the pods the selector policy admits postgres; through the waypoint, where nothing is attached, it admits
    // the waypoint's identity. Both ways let the call in by the same policy, so it is allowed whichever way it took.
    { name: 'a selector policy that admits postgres and the waypoint: allowed both ways', actual: () => judged(withPolicies(WAYPOINT_SHOP, recommenderPostgresAndWaypoint)), expected: 'allowed' },
  ]);
});

describe('allowed, not seen', () => {
  // server-allow, with recommender let in on TCP 8080 too.
  const serverAllowRecommender = networkPolicy('traffic', 'server-allow', {
    ...SERVER_ALLOW.spec,
    ingress: [
      ...(SERVER_ALLOW.spec.ingress ?? []),
      { from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'shop' } }, podSelector: app('recommender') }], ports: [{ protocol: 'TCP', port: 8080 }] },
    ],
  });

  rows([
    {
      // client called server, so its allowed call is no call not seen; no Prometheus runs here.
      name: 'a workload Kubescape watched from its start lists the calls a policy allows that it did not see',
      actual: () => {
        const w = modelOf(withPolicies(trafficResources(), serverAllowRecommender), replacing(TRAFFIC_RECORDS, RECORDS.server, complete(RECORDS.server))).workloads.get(server);
        return { state: w?.state, allowedNotSeen: pairs(w?.allowedNotSeen) };
      },
      expected: { state: { kind: 'complete' }, allowedNotSeen: [['shop / recommender', 'TCP 8080']] },
    },
    {
      name: 'a workload that started before Kubescape lists none, and says why',
      actual: () => ({
        allowedNotSeen: pairs(modelOf(withPolicies(trafficResources(), serverAllowRecommender), TRAFFIC_RECORDS).workloads.get(server)?.allowedNotSeen),
        text: ALLOWED_NOT_SEEN_ONLY_COMPLETE,
      }),
      expected: { allowedNotSeen: null, text: 'netatlas lists the allowed calls Kubescape did not see only for a workload it watched from the start.' },
    },
    {
      // Kubescape writes a peer by its pod's labels. server's record names client by a label client's pods no longer
      // carry, so no running workload matches it, and server-allow's call from client may be the very call it holds.
      // client's own record of the call is gone, so nothing else shows it seen.
      name: 'a workload whose record names a peer no running workload matches lists none, and says why',
      actual: () => {
        const versioned = withSpec(RECORDS.server, { ingress: RECORDS.server.spec.ingress.map((n) => ({ ...n, podSelector: { matchLabels: { app: 'client', version: '1' } } })) });
        const r = withPods(trafficResources(), client, (p) => ({ ...p, labels: { ...p.labels, version: '2' } }));
        const w = modelOf(r, without(replacing(TRAFFIC_RECORDS, RECORDS.server, complete(versioned)), RECORDS.clientToServer)).workloads.get(server);
        return { state: w?.state, calledIt: pairs(w?.calledIt), allowedNotSeen: pairs(w?.allowedNotSeen), note: w?.allowedNotSeenNote };
      },
      expected: {
        state: { kind: 'complete' },
        calledIt: [],
        allowedNotSeen: null,
        note: 'netatlas lists the allowed calls Kubescape did not see only when it can match each peer of the record: one names labels no running workload has.',
      },
    },
  ]);
});

// Calls Kubescape saw in a cluster that runs Cilium, judged against NetworkPolicies and Cilium's policies together.
describe('a call Kubescape saw in a cluster that runs Cilium', () => {
  const tcp8080 = { ports: [{ port: '8080', protocol: 'TCP' }] };
  /** shop's client calling out through one egress rule of its own. */
  const clientOut = (entry: CiliumEgressRule) => cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [entry] } });
  /** A NetworkPolicy that lets every caller in legacy into cart on TCP 8080. */
  const cartFromLegacy = networkPolicy('shop', 'cart-from-legacy', {
    podSelector: app('cart'),
    policyTypes: ['Ingress'],
    ingress: [{ from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'legacy' } } }], ports: [{ protocol: 'TCP', port: 8080 }] }],
  });
  /** A cluster-wide deny of every caller in legacy to cart on TCP 8080. */
  const refuseLegacy = ccnp('refuse-legacy-to-cart', {
    spec: { endpointSelector: app('cart'), ingressDeny: [{ fromEndpoints: [{ matchLabels: { 'k8s:io.kubernetes.pod.namespace': 'legacy' } }], toPorts: [tcp8080] }] },
  });
  /**
   * The Cilium cluster with legacy let into cart by a NetworkPolicy and with no Istio policy on cart, whose cart-callers
   * would refuse legacy's client on its own: the Cilium deny alone then decides.
   */
  const legacyLetIn = withPolicies({ ...CILIUM, authorizationPolicies: (CILIUM.authorizationPolicies === 'not-installed' ? [] : CILIUM.authorizationPolicies).filter((p) => p.metadata.name !== 'cart-callers') }, cartFromLegacy);
  const judged = (r: ClusterResources, from: string, to: string) => judgeObserved(r, networkEvaluator(r), evaluateAuthorizationPolicies(r), { from, to, protocol: 'TCP', port: 8080 });

  rows([
    {
      name: 'a call on TCP 8080 whose caller may make it only by a rule netatlas does not evaluate is not evaluated, and one without that field is allowed',
      actual: () => [
        judged(withCilium(CILIUM, clientOut({ toEndpoints: [app('recommender')], toFoo: [] })), 'shop/Deployment/client', recommender),
        judged(withCilium(CILIUM, clientOut({ toEndpoints: [app('recommender')] })), 'shop/Deployment/client', recommender),
      ],
      expected: ['not-evaluated', 'allowed'],
    },
    {
      name: 'a call on TCP 8080 that a cluster-wide Cilium deny refuses is refused, and one without the deny is allowed',
      actual: () => [judged(withCilium(legacyLetIn, refuseLegacy), 'legacy/Deployment/client', 'shop/Deployment/cart'), judged(legacyLetIn, 'legacy/Deployment/client', 'shop/Deployment/cart')],
      expected: ['refused', 'allowed'],
    },
  ]);
});

// The map's lines in a cluster that runs Cilium as Kubescape's calls read them: a line of a Cilium policy counts as a
// NetworkPolicy's does, and a line netatlas cannot tell lets nothing through for certain.
describe("the map's Cilium lines under the calls Kubescape saw", () => {
  const tcp8080 = { ports: [{ port: '8080', protocol: 'TCP' }] };
  /** The observed cluster run by Cilium at its default settings, with these Cilium policies. */
  const ciliumTraffic = (...policies: CiliumPolicyObject[]): ClusterResources => ({ ...withCilium(trafficResources(), ...policies), enforcer: 'Cilium', ciliumSettings: CILIUM.ciliumSettings });
  /** server's ingress letting in shop's recommender on TCP 8080, beside server-allow, with more fields on its one rule. */
  const serverIn = (more: Partial<CiliumIngressRule> = {}) =>
    cnp('traffic', 'server-in', { spec: { endpointSelector: app('server'), ingress: [{ fromEndpoints: [{ matchLabels: { app: 'recommender', 'k8s:io.kubernetes.pod.namespace': 'shop' } }], toPorts: [tcp8080], ...more }] } });
  /** client's four records marked complete: a client Kubescape watched from its start. */
  const completeClient = () => {
    const done = [RECORDS.clientToServer, RECORDS.clientRecommender, RECORDS.clientOutsideHttp, RECORDS.clientOutsideTcp].map((record) => complete(record));
    return TRAFFIC_RECORDS.map((x) => done.find((d) => d.metadata.name === x.metadata.name) ?? x);
  };

  rows([
    {
      // Unread settings could restrict recommender's ingress, which no policy selects.
      name: "a call on TCP 8080 over a line netatlas cannot tell because it cannot read Cilium's settings is not evaluated, and is allowed where it reads them",
      actual: () => {
        const toRecommender = cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toEndpoints: [app('recommender')], toPorts: [tcp8080] }] } });
        return [withSettings(withCilium(CILIUM, toRecommender), { state: 'forbidden' }), withCilium(CILIUM, toRecommender)].map((r) =>
          judgeObserved(r, networkEvaluator(r), evaluateAuthorizationPolicies(r), { from: 'shop/Deployment/client', to: recommender, protocol: 'TCP', port: 8080 }),
        );
      },
      expected: ['not-evaluated', 'allowed'],
    },
    {
      // server's record is complete, and Kubescape saw no call from recommender.
      name: "lists a caller a Cilium policy lets in that Kubescape did not see, and none a line netatlas cannot tell leads from",
      actual: () =>
        [ciliumTraffic(serverIn()), ciliumTraffic(serverIn({ toFoo: [] }))].map((r) =>
          pairs(modelOf(r, replacing(TRAFFIC_RECORDS, RECORDS.server, complete(RECORDS.server))).workloads.get(server)?.allowedNotSeen),
        ),
      expected: [[['shop / recommender', 'TCP 8080']], []],
    },
    {
      // client's record is complete, and Kubescape saw no call from it to late.
      name: 'lists a call out that a Cilium policy allows and Kubescape did not see, as it lists one a NetworkPolicy allows',
      actual: () => {
        const ciliumOut = cnp('traffic', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toEndpoints: [app('late')], toPorts: [tcp8080] }] } });
        const networkPolicyOut = networkPolicy('traffic', 'client-out', { podSelector: app('client'), policyTypes: ['Egress'], egress: [{ to: [{ podSelector: app('late') }], ports: [{ protocol: 'TCP', port: 8080 }] }] });
        return [ciliumTraffic(ciliumOut), withPolicies(trafficResources(), networkPolicyOut)].map((r) => pairs(modelOf(r, completeClient()).workloads.get(client)?.allowedNotSeen));
      },
      expected: [[['traffic / late', 'TCP 8080']], [['traffic / late', 'TCP 8080']]],
    },
  ]);
});

// A role kept from an earlier release lists neither Cilium kind where the cluster serves cilium.io. A Cilium policy
// netatlas may not read could allow or deny any call, so the network layer cannot judge one, as with refused NetworkPolicies.
describe('a call Kubescape saw where netatlas may not read the Cilium kinds', () => {
  const tcp8080 = { ports: [{ port: '8080', protocol: 'TCP' }] };
  const tcp443 = { ports: [{ port: '443', protocol: 'TCP' }] };
  const clientOut = validated(
    cnp('shop', 'client-out', {
      spec: { endpointSelector: app('client'), egress: [{ toEndpoints: [app('recommender')], toPorts: [tcp8080] }, { toCIDR: ['203.0.113.0/24'], toPorts: [tcp443] }] },
    }),
  );
  const READABLE = withCilium(CILIUM, clientOut);
  /** READABLE as the reader gives it when the role may not list these Cilium kinds: none of them, and each in readErrors. */
  const refusing = (...kinds: ('ciliumnetworkpolicies' | 'ciliumclusterwidenetworkpolicies')[]): ClusterResources => ({
    ...READABLE,
    ciliumPolicies: [],
    readErrors: kinds.map((kind) => ({ kind, reason: 'forbidden' as const })),
  });
  const judged = (r: ClusterResources, to: string | { address: string }, port: number) =>
    judgeObserved(r, networkEvaluator(r), evaluateAuthorizationPolicies(r), { from: 'shop/Deployment/client', to, protocol: 'TCP', port });

  rows([
    {
      name: 'a call to a workload is not evaluated where the role may not list CiliumNetworkPolicies, or either Cilium kind, and allowed where it may',
      actual: () => [refusing('ciliumnetworkpolicies'), refusing('ciliumclusterwidenetworkpolicies', 'ciliumnetworkpolicies'), READABLE].map((r) => judged(r, recommender, 8080)),
      expected: ['not-evaluated', 'not-evaluated', 'allowed'],
    },
    {
      name: 'a call to an address is not evaluated where the role may not list CiliumClusterwideNetworkPolicies, and allowed where it may',
      actual: () => [refusing('ciliumclusterwidenetworkpolicies'), READABLE].map((r) => judged(r, { address: '203.0.113.10' }, 443)),
      expected: ['not-evaluated', 'allowed'],
    },
  ]);
});

// Calls Kubescape saw that Cilium's rules leave open for reasons netatlas cannot see: a node reaches the pods on it whatever
// policy restricts them (allow-localhost, on unless set to policy), and the entity cluster holds the API server, whose
// address may be outside the cluster. Neither is refused for certain.
describe('a call Kubescape saw that Cilium may let through for a reason netatlas cannot see', () => {
  const tcp443 = { ports: [{ port: '443', protocol: 'TCP' }] };
  /** The Cilium cluster with shop/node-agent and without cart-callers, so that the network alone decides who reaches cart. */
  const onNodeNetwork = (() => {
    const r = withNodeAgent(CILIUM);
    return { ...r, authorizationPolicies: (r.authorizationPolicies === 'not-installed' ? [] : r.authorizationPolicies).filter((p) => p.metadata.name !== 'cart-callers') };
  })();
  /** The same node-agent as an ordinary pod. */
  const asPod: ClusterResources = { ...onNodeNetwork, pods: onNodeNetwork.pods.map((p) => (p.workload.name === 'node-agent' ? { ...p, hostNetwork: false } : p)) };
  const judged = (r: ClusterResources, from: string, to: string | { address: string }, port: number) =>
    judgeObserved(r, networkEvaluator(r), evaluateAuthorizationPolicies(r), { from, to, protocol: 'TCP', port });
  /** client's egress open to one entity on TCP 443. */
  const toEntity = (entity: string) => withCilium(CILIUM, cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toEntities: [entity], toPorts: [tcp443] }] } }));

  rows([
    {
      // cart-allow lets in frontend only. With allow-localhost set to policy, only policy lets the node in.
      name: "a call into a restricted pod from a workload on the node's network is not evaluated, and refused where allow-localhost is policy or the caller is a pod",
      actual: () => [onNodeNetwork, withSettings(onNodeNetwork, { allowLocalhost: 'policy' }), asPod].map((r) => judged(r, 'shop/Deployment/node-agent', 'shop/Deployment/cart', 8080)),
      expected: ['not-evaluated', 'refused', 'refused'],
    },
    {
      // host and remote-node hold the nodes, whose addresses netatlas does not know; world-ipv6 holds no IPv4 address.
      name: 'a call to an address outside the cluster that a rule allowing the entity cluster, the API server, host or remote-node may admit is not evaluated, and one a rule allowing world-ipv6 only is refused',
      actual: () => ['cluster', 'kube-apiserver', 'host', 'remote-node', 'world-ipv6'].map((entity) => judged(toEntity(entity), 'shop/Deployment/client', { address: '198.51.100.10' }, 443)),
      expected: ['not-evaluated', 'not-evaluated', 'not-evaluated', 'not-evaluated', 'refused'],
    },
  ]);
});
