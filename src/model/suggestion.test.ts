import { describe, expect, it } from 'vitest';
import { draftToCreate, removeRow } from '@/editor/draft';
import { renamed, withAnnotation, withLabel, withoutLabel, withStatus } from './fixtures/findings';
import clientSuggested from './fixtures/kubescape/generatednetworkpolicies.traffic.deployment-client.json';
import lateSuggested from './fixtures/kubescape/generatednetworkpolicies.traffic.deployment-late.json';
import serverSuggested from './fixtures/kubescape/generatednetworkpolicies.traffic.deployment-server.json';
import {
  complete,
  dataOf,
  INIT_RECORDS,
  initResources,
  meshResources,
  observedOf,
  RECORDS,
  replacing,
  TRAFFIC_RECORDS,
  trafficResources,
  withAppContainers,
  withInitContainers,
  without,
  withPods,
} from './fixtures/observed';
import { clusterGraph } from './graph';
import { workloadProfiles } from './observed';
import type { ProfileRecord } from './profiles';
import { addressNameText, draftNotes, readGeneratedPolicy, sourceSentence, suggestionKey, suggestionName, suggestionOf, type GeneratedRead, type Suggestion } from './suggestion';
import type { Peer, PolicyRule } from './types';

const client = 'traffic/Deployment/client';
const server = 'traffic/Deployment/server';
const late = 'traffic/Deployment/late';
const starter = 'init/Deployment/starter';
const meshClient = 'mesh/Deployment/client';

const CLIENT = { namespace: 'traffic', kind: 'Deployment', name: 'client' };
const SERVER = { namespace: 'traffic', kind: 'Deployment', name: 'server' };
const LATE = { namespace: 'traffic', kind: 'Deployment', name: 'late' };
const STARTER = { namespace: 'init', kind: 'Deployment', name: 'starter' };
const STATEFUL_SERVER = { namespace: 'traffic', kind: 'StatefulSet', name: 'server' };
const MESH_CLIENT = { namespace: 'mesh', kind: 'Deployment', name: 'client' };

/** client's four records of run 3, ReplicaSet 7bd77d9764: the ones current while that version runs. */
const RUN_3_CLIENT = [RECORDS.clientToServer, RECORDS.clientRecommender, RECORDS.clientOutsideHttp, RECORDS.clientOutsideTcp] as const;

const profiles = (records: readonly unknown[]): readonly ProfileRecord[] => dataOf(records).profiles;
/** The record as one of another ReplicaSet of the same Deployment wrote it, which no running pod's hash names. */
const ofAnEarlierVersion = <T extends Parameters<typeof withLabel>[0]>(record: T) => withLabel(record, 'kubescape.io/instance-template-hash', '6d9f5c8b47');
/** The parsed fixture without one key. */
const omit = (o: object, key: string): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));

/** A rule as `<peer> <ports>`: an address block as written, a pod selector by its labels after the namespace it names, if any. */
function ruleText(rule: PolicyRule): string {
  const peer = (p: Peer) => {
    if (p.ipBlock) return p.ipBlock.cidr;
    const ns = p.namespaceSelector?.matchLabels?.['kubernetes.io/metadata.name'];
    const labels = Object.entries(p.podSelector?.matchLabels ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');
    return ns === undefined ? labels : `${ns} ${labels}`;
  };
  return `${(rule.to ?? []).map(peer).join(', ')} ${(rule.ports ?? []).map((p) => `${p.protocol} ${p.port}`).join(', ')}`;
}

/**
 * Kubescape's suggestion for another workload, with the rules of `item` and its names and workload labels as Kubescape
 * writes them for that workload. The trial holds no suggestion for these workloads; the rows that use one are about
 * whether the policy is offered, which its rules do not decide.
 */
function suggestedFor(item: typeof lateSuggested | typeof serverSuggested, w: { namespace: string; kind: string; name: string }, name: string, app: string): unknown {
  const labels = { ...item.metadata.labels, 'kubescape.io/workload-namespace': w.namespace, 'kubescape.io/workload-kind': w.kind, 'kubescape.io/workload-name': w.name };
  const metadata = { ...item.metadata, name, namespace: w.namespace, labels };
  return {
    ...item,
    metadata,
    spec: { ...item.spec, metadata: { ...item.spec.metadata, name, namespace: w.namespace, labels }, spec: { ...item.spec.spec, podSelector: { matchLabels: { app } } } },
  };
}

/** run 3's client, whose containers ran before Kubescape started, with what the GET gave: the policy Kubescape built from its records, unless another answer is given. */
const clientSuggestion = (read: GeneratedRead = readGeneratedPolicy(clientSuggested)) =>
  suggestionOf(read, observedOf(trafficResources(), TRAFFIC_RECORDS, client), CLIENT, profiles(RUN_3_CLIENT));

/** What the reader makes of a variant of deployment-client: the record it names when it cannot read it. */
function readOf(item: unknown) {
  const read = readGeneratedPolicy(item);
  return read.kind === 'unreadable' ? { kind: read.kind, record: read.record } : { kind: read.kind };
}

interface Row {
  readonly name: string;
  readonly actual: () => unknown;
  readonly expected: unknown;
}

// Rows named by whole sentences run as a loop, so Vitest does not cut their titles short.
const rows = (list: readonly Row[]) => {
  for (const { name, actual, expected } of list) it(name, () => expect(actual()).toStrictEqual(expected));
};

const SAW_THE_NAME = 'Kubescape saw the name outside-http.example for this address';
const STARTED_LATE_CLIENT =
  'Kubescape started watching after these containers were already running. A connection opened before then and kept open is not in this policy, and this policy would refuse it when it reconnects. For a record from the start, restart the workload (kubectl -n traffic rollout restart deployment/client) and review this again once Kubescape has learned it.';
const EARLIER_VERSION =
  'Kubescape built some rules from an earlier version of this workload, which its storage deletes within 6 hours. Remove them before you create the policy unless the running version still needs them.';

describe('the policy Kubescape suggested, as a draft', () => {
  rows([
    {
      // The rules stay as Kubescape wrote them, the DNS rule to UDP 53 alone among them: netatlas adds none. The policy
      // keeps the type Kubescape's spec.spec gives it, so its YAML is a whole NetworkPolicy.
      name: "deployment-client names only its name and namespace, and holds Kubescape's egress rules in their order and no ingress rule",
      actual: () => {
        const { policy } = clientSuggestion();
        return { apiVersion: policy.apiVersion, kind: policy.kind, metadata: policy.metadata, policyTypes: policy.spec.policyTypes, egress: policy.spec.egress?.map(ruleText), ingress: policy.spec.ingress };
      },
      expected: {
        apiVersion: 'networking.k8s.io/v1',
        kind: 'NetworkPolicy',
        metadata: { name: 'deployment-client', namespace: 'traffic' },
        policyTypes: ['Ingress', 'Egress'],
        egress: ['172.18.0.3/32 TCP 8078', '172.18.0.3/32 TCP 8080', 'kube-system k8s-app=kube-dns UDP 53', 'shop app=recommender TCP 8080', 'app=server TCP 8080'],
        ingress: [],
      },
    },
    {
      // policyRef holds one entry per address, so the rule on TCP 8078, whose record named nothing, shows the name too.
      name: 'the name Kubescape saw for 172.18.0.3 stands beside both rules to that address, and beside no other address',
      actual: () => {
        const s = clientSuggestion();
        const blocks = (s.policy.spec.egress ?? []).flatMap((rule) => (rule.to ?? []).flatMap((p) => (p.ipBlock ? [p.ipBlock.cidr] : [])));
        return { names: [...s.names], notes: blocks.map((cidr) => addressNameText(s.names, cidr)), another: addressNameText(s.names, '172.18.0.4/32') };
      },
      expected: { names: [['172.18.0.3/32', 'outside-http.example.']], notes: [SAW_THE_NAME, SAW_THE_NAME], another: null },
    },
    {
      // Kubescape writes a field it has no value for as an empty string, as this entry's name and server, and its
      // profiles' dns: an entry whose dns is empty names nothing.
      name: 'an address whose policyRef entry has an empty dns gets no name, and no sentence beside its rules',
      actual: () => {
        const s = clientSuggestion(readGeneratedPolicy({ ...clientSuggested, policyRef: clientSuggested.policyRef.map((ref) => ({ ...ref, dns: '' })) }));
        return { names: [...s.names], note: addressNameText(s.names, '172.18.0.3/32') };
      },
      expected: { names: [], note: null },
    },
    {
      // late called nothing while Kubescape learned it, so Kubescape's policy lets nothing in or out.
      name: 'deployment-late refuses every call both ways: both sides restricted and no rule on either',
      actual: () => {
        const { spec } = suggestionOf(readGeneratedPolicy(lateSuggested), observedOf(trafficResources(), TRAFFIC_RECORDS, late), LATE, profiles([RECORDS.late])).policy;
        return { policyTypes: spec.policyTypes, ingress: spec.ingress, egress: spec.egress };
      },
      expected: { policyTypes: ['Ingress', 'Egress'], ingress: [], egress: [] },
    },
    {
      // late's suggestion calls no address outside the cluster, and Kubescape then writes no policyRef at all.
      name: 'the reader keeps the address and the name of each policyRef entry, and reads a suggestion without one as none',
      actual: () =>
        [clientSuggested, lateSuggested].map((item) => {
          const read = readGeneratedPolicy(item);
          return read.kind === 'read' ? read.value.policyRef : read;
        }),
      expected: [[{ ipBlock: '172.18.0.3/32', dns: 'outside-http.example.' }], []],
    },
    {
      // Every NetworkPolicy selects its pods, so a spec without a podSelector is not one netatlas can offer.
      name: 'the reader cannot read a suggestion whose spec.spec has no podSelector, and names the record',
      actual: () => readOf({ ...clientSuggested, spec: { ...clientSuggested.spec, spec: omit(clientSuggested.spec.spec, 'podSelector') } }),
      expected: { kind: 'unreadable', record: { namespace: 'traffic', name: 'deployment-client' } },
    },
    {
      // An entry with no dns at all is not one whose name Kubescape did not see: netatlas cannot tell what it means.
      name: 'the reader cannot read a suggestion whose policyRef entry has no dns, and names the record',
      actual: () => readOf({ ...clientSuggested, policyRef: clientSuggested.policyRef.map((ref) => omit(ref, 'dns')) }),
      expected: { kind: 'unreadable', record: { namespace: 'traffic', name: 'deployment-client' } },
    },
    {
      name: 'the name Kubescape gives a suggestion is the kind in lower case, then the name',
      actual: () => [suggestionName('Deployment', 'client'), suggestionName('StatefulSet', 'server')],
      expected: ['deployment-client', 'statefulset-server'],
    },
  ]);
});

describe('the rules only an earlier version of the workload explains', () => {
  rows([
    {
      name: "with run 3's records current, every rule of deployment-client is explained by one of them",
      actual: () => clientSuggestion().earlierOnly,
      expected: [],
    },
    {
      // The running version has no container outside-tcp: its record is of the ReplicaSet before, and only it called TCP 8078.
      name: 'the rule to 172.18.0.3 on TCP 8078, which only an earlier version called, is flagged, and the banner says so',
      actual: () => {
        const r = withPods(trafficResources(), client, (p) => withAppContainers(p, ['to-server', 'recommender', 'outside-http']));
        const earlierTcp = ofAnEarlierVersion(RECORDS.clientOutsideTcp);
        const w = observedOf(r, replacing(TRAFFIC_RECORDS, RECORDS.clientOutsideTcp, earlierTcp), client);
        const s = suggestionOf(readGeneratedPolicy(clientSuggested), w, CLIENT, profiles([RECORDS.clientToServer, RECORDS.clientRecommender, RECORDS.clientOutsideHttp]));
        return { earlierOnly: s.earlierOnly, offer: s.offer };
      },
      expected: {
        earlierOnly: [{ side: 'out', rule: 0, text: 'only an earlier version of this workload made these calls' }],
        offer: { kind: 'offered', banners: [STARTED_LATE_CLIENT, EARLIER_VERSION] },
      },
    },
    {
      // Only the record of the version before called shop's recommender. The running version's calls to server and to
      // 172.18.0.3 are on TCP 8080 too: they explain the rule's port, not its peer.
      name: "the rule to shop's recommender on TCP 8080, which only an earlier version called, is flagged, though other calls were on TCP 8080",
      actual: () => {
        const r = withPods(trafficResources(), client, (p) => withAppContainers(p, ['to-server', 'outside-http', 'outside-tcp']));
        const w = observedOf(r, replacing(TRAFFIC_RECORDS, RECORDS.clientRecommender, ofAnEarlierVersion(RECORDS.clientRecommender)), client);
        return suggestionOf(readGeneratedPolicy(clientSuggested), w, CLIENT, profiles([RECORDS.clientToServer, RECORDS.clientOutsideHttp, RECORDS.clientOutsideTcp])).earlierOnly;
      },
      expected: [{ side: 'out', rule: 3, text: 'only an earlier version of this workload made these calls' }],
    },
    {
      name: "deployment-server's ingress rule, with server's only record of an earlier version, is flagged as received by it",
      actual: () => {
        const w = observedOf(trafficResources(), replacing(TRAFFIC_RECORDS, RECORDS.server, ofAnEarlierVersion(RECORDS.server)), server);
        return suggestionOf(readGeneratedPolicy(serverSuggested), w, SERVER, []).earlierOnly;
      },
      expected: [{ side: 'in', rule: 0, text: 'only an earlier version of this workload received these calls' }],
    },
  ]);
});

const MADE_EARLIER = 'only an earlier version of this workload made these calls';
const ADDRESSES_NOT_NAMES = 'A NetworkPolicy allows addresses, not names. If one of these names moves to another address, its rule no longer lets the calls out.';

// draftNotes is worked out again on every edit of the draft. Row ids are `<side>:<rule>:<peer>`: deployment-client's egress
// rules 0 and 1 go to 172.18.0.3, rule 2 to Kubernetes DNS, rule 3 to shop's recommender and rule 4 to server. The flags
// stand as suggestionOf gives them (the rows above); here they are given as data.
describe("what the editor writes beside the rows and under the boxes of deployment-client", () => {
  /** The notes as lists, in the order the editor walks its rows and boxes. */
  const notesOf = (n: ReturnType<typeof draftNotes>) => ({ rows: [...n.rows], groups: [...n.groups] });
  const draft = () => draftToCreate(clientSuggestion().policy);
  const flagged = (...rules: number[]) => ({ names: clientSuggestion().names, earlierOnly: rules.map((rule) => ({ side: 'out' as const, rule, text: MADE_EARLIER })) });

  rows([
    {
      name: 'the name Kubescape saw stands beside each row to 172.18.0.3, and the note on names under the box of addresses outside the cluster',
      actual: () => notesOf(draftNotes(draft(), clientSuggestion())),
      expected: {
        rows: [
          ['out:0:0', [SAW_THE_NAME]],
          ['out:1:0', [SAW_THE_NAME]],
        ],
        groups: [['out:outside', ADDRESSES_NOT_NAMES]],
      },
    },
    {
      name: 'with no name seen for its addresses, no row has a note and the box has none',
      actual: () => {
        const s = clientSuggestion(readGeneratedPolicy({ ...clientSuggested, policyRef: clientSuggested.policyRef.map((ref) => ({ ...ref, dns: '' })) }));
        return notesOf(draftNotes(draftToCreate(s.policy), s));
      },
      expected: { rows: [], groups: [] },
    },
    {
      name: 'once both rows to 172.18.0.3 are removed, the box of addresses outside the cluster has no note',
      actual: () => notesOf(draftNotes(removeRow(removeRow(draft(), 'out', 'out:0:0'), 'out', 'out:1:0'), clientSuggestion())),
      expected: { rows: [], groups: [] },
    },
    {
      name: 'the flag of a rule only an earlier version explains stands beside its row, after the name Kubescape saw',
      actual: () => notesOf(draftNotes(draft(), flagged(0, 3))),
      expected: {
        rows: [
          ['out:0:0', [SAW_THE_NAME, MADE_EARLIER]],
          ['out:1:0', [SAW_THE_NAME]],
          ['out:3:0', [MADE_EARLIER]],
        ],
        groups: [['out:outside', ADDRESSES_NOT_NAMES]],
      },
    },
    {
      // Row ids keep their rule's index, so a removed row moves no flag onto another rule.
      name: 'after the row to 172.18.0.3 on TCP 8080 is removed, the flag of rule 3 stays beside its row',
      actual: () => notesOf(draftNotes(removeRow(draft(), 'out', 'out:1:0'), flagged(3))),
      expected: {
        rows: [
          ['out:0:0', [SAW_THE_NAME]],
          ['out:3:0', [MADE_EARLIER]],
        ],
        groups: [['out:outside', ADDRESSES_NOT_NAMES]],
      },
    },
    {
      // deployment-client has no ingress rule, so a flag of ingress rule 0 has no row; it never lands on egress rule 0.
      name: 'the flag of an ingress rule stands beside no egress row of the same index',
      actual: () => notesOf(draftNotes(draft(), { names: clientSuggestion().names, earlierOnly: [{ side: 'in', rule: 0, text: 'only an earlier version of this workload received these calls' }] })),
      expected: {
        rows: [
          ['out:0:0', [SAW_THE_NAME]],
          ['out:1:0', [SAW_THE_NAME]],
        ],
        groups: [['out:outside', ADDRESSES_NOT_NAMES]],
      },
    },
  ]);
});

/** client with a fifth container, extra, whose record Kubescape ended with the status `failed`. */
const EXTRA_FAILED = withStatus(withLabel(renamed(RECORDS.clientOutsideTcp, 'replicaset-client-7bd77d9764-extra-1a2b-3c4d'), 'kubescape.io/workload-container-name', 'extra'), 'failed');
/** server as a StatefulSet: its pod carries no ReplicaSet hash, and Kubescape's record of it none either. */
const STATEFUL_RECORD = withoutLabel(complete(withLabel(RECORDS.server, 'kubescape.io/workload-kind', 'StatefulSet')), 'kubescape.io/instance-template-hash');
const SERVER_LEARNING = withStatus(RECORDS.server, 'ready');
/** mesh's client as Kubescape recorded its four containers, here watched from their start. */
const MESH_CLIENT_OWN = [RECORDS.meshClientToServer, RECORDS.meshClientRecommender, RECORDS.meshClientOutsideHttp, RECORDS.meshClientOutsideTcp].map((record) => complete(record));
const NO_RECORD = 'Kubescape has no record of this workload. It records a container a few minutes after it sees it start, and skips the workloads it is told to ignore.';

describe('whether the policy is offered', () => {
  rows([
    {
      name: 'started late: offered, with the banner that says how to get a record from the start',
      actual: () => clientSuggestion().offer,
      expected: { kind: 'offered', banners: [STARTED_LATE_CLIENT] },
    },
    {
      name: 'complete: offered, with no banner',
      actual: () => suggestionOf(readGeneratedPolicy(lateSuggested), observedOf(trafficResources(), TRAFFIC_RECORDS, late), LATE, profiles([RECORDS.late])).offer,
      expected: { kind: 'offered', banners: [] },
    },
    {
      // In a mesh the sidecar makes the workload's calls, so a record without it is one Kubescape began late.
      name: 'a meshed workload whose sidecar Kubescape has no record of: offered, with the banner that says how to get a record from the start',
      actual: () => {
        const w = observedOf(meshResources(), [...MESH_CLIENT_OWN, RECORDS.meshServer, RECORDS.meshServerProxy], meshClient);
        return suggestionOf(readGeneratedPolicy(suggestedFor(lateSuggested, MESH_CLIENT, 'deployment-client', 'client')), w, MESH_CLIENT, profiles(MESH_CLIENT_OWN)).offer;
      },
      expected: {
        kind: 'offered',
        banners: [
          'Kubescape started watching after these containers were already running. A connection opened before then and kept open is not in this policy, and this policy would refuse it when it reconnects. For a record from the start, restart the workload (kubectl -n mesh rollout restart deployment/client) and review this again once Kubescape has learned it.',
        ],
      },
    },
    {
      // The view writes the time Kubescape stops learning (2026-11-29T11:34:22Z, server's record created at 11:32:22 with
      // a learning period of 2m) in the reader's own zone where the sentence holds {until}, as the panel's link does.
      name: 'still learning: not offered, with when Kubescape stops learning',
      actual: () => {
        const w = observedOf(trafficResources(), replacing(TRAFFIC_RECORDS, RECORDS.server, SERVER_LEARNING), server);
        return suggestionOf(readGeneratedPolicy(serverSuggested), w, SERVER, profiles([SERVER_LEARNING])).offer;
      },
      expected: { kind: 'not-offered', reason: 'Kubescape is still learning this workload, until about {until}. A policy made now would refuse every call it has not seen yet.' },
    },
    {
      name: "not recorded: not offered, naming the container with Kubescape's word",
      actual: () => {
        const r = withPods(trafficResources(), client, (p) => withAppContainers(p, ['to-server', 'recommender', 'outside-http', 'outside-tcp', 'extra']));
        const w = observedOf(r, [...TRAFFIC_RECORDS, EXTRA_FAILED], client);
        return suggestionOf(readGeneratedPolicy(clientSuggested), w, CLIENT, profiles([...RUN_3_CLIENT, EXTRA_FAILED])).offer;
      },
      expected: { kind: 'not-offered', reason: 'Kubescape did not record extra: failed.' },
    },
    {
      // Storage can still answer the suggestion it built from records it has since deleted.
      name: 'no record: not offered, with what the panel says of a workload with no record',
      actual: () => {
        const w = observedOf(trafficResources(), without(TRAFFIC_RECORDS, ...RUN_3_CLIENT, RECORDS.clientRun1), client);
        return suggestionOf(readGeneratedPolicy(clientSuggested), w, CLIENT, []).offer;
      },
      expected: { kind: 'not-offered', reason: NO_RECORD },
    },
    {
      // A workload with no record explains why the GET found no suggestion, so the record's reason is the one given.
      name: "no record, and the GET found no suggestion: not offered, with the record's reason",
      actual: () => suggestionOf({ kind: 'missing' }, observedOf(trafficResources(), without(TRAFFIC_RECORDS, ...RUN_3_CLIENT, RECORDS.clientRun1), client), CLIENT, []).offer,
      expected: { kind: 'not-offered', reason: NO_RECORD },
    },
    {
      name: 'the GET found no suggestion: not offered, though the record would offer one',
      actual: () => clientSuggestion({ kind: 'missing' }).offer,
      expected: { kind: 'not-offered', reason: 'Kubescape did not return a suggestion for this workload.' },
    },
    {
      // The refusal is of the suggestion alone: a role that reads the profiles, which the same page shows, may still
      // not get the policies Kubescape suggests, so the sentence names those, never the connections.
      name: 'the GET refused: not offered, saying netatlas may not read the policies Kubescape suggests',
      actual: () => clientSuggestion({ kind: 'forbidden' }).offer,
      expected: { kind: 'not-offered', reason: 'netatlas may not read the policies Kubescape suggests here.' },
    },
    {
      // Design section 7: a GET that failed gives the cluster's state, here a Kubescape that does not answer.
      name: "the GET failed: not offered, with the cluster's state for a Kubescape that does not answer",
      actual: () => clientSuggestion({ kind: 'failed' }).offer,
      expected: { kind: 'not-offered', reason: 'Kubescape is not answering.' },
    },
    {
      // The reason is the reader's, as readGeneratedPolicy gives it for a policyRef that is not a list.
      name: 'a suggestion netatlas cannot read: not offered, with why',
      actual: () =>
        clientSuggestion({ kind: 'unreadable', record: { namespace: 'traffic', name: 'deployment-client' }, subject: null, container: null, reason: 'its policyRef is not a list' }).offer,
      expected: { kind: 'not-offered', reason: "netatlas cannot read Kubescape's suggestion: its policyRef is not a list." },
    },
    {
      // A StatefulSet's pods carry no ReplicaSet hash, so every record of it counts, an earlier version's among them.
      name: "a StatefulSet watched from its start: offered, with the sentence that its versions' records cannot be told apart",
      actual: () => {
        const r = withPods(trafficResources(), server, (p) => ({ ...p, name: 'server-0', labels: { app: 'server' }, workload: { kind: 'StatefulSet', name: 'server' } }));
        const w = observedOf(r, replacing(TRAFFIC_RECORDS, RECORDS.server, STATEFUL_RECORD), 'traffic/StatefulSet/server');
        return suggestionOf(readGeneratedPolicy(suggestedFor(serverSuggested, STATEFUL_SERVER, 'statefulset-server', 'server')), w, STATEFUL_SERVER, profiles([STATEFUL_RECORD])).offer;
      },
      expected: { kind: 'offered', banners: ["netatlas cannot tell an earlier version's records apart for a StatefulSet: the rules may include calls of an earlier version."] },
    },
    {
      // starter's app was watched from its start; only its init container fetch-config has no record, so the banner is
      // the init container's, with the command of the started-late banner where it says to restart the workload.
      name: "an init container with no record: offered, with the init container's banner and the restart command",
      actual: () =>
        suggestionOf(
          readGeneratedPolicy(suggestedFor(lateSuggested, STARTER, 'deployment-starter', 'starter')),
          observedOf(initResources('9c6c4c578'), INIT_RECORDS, starter),
          STARTER,
          profiles([RECORDS.starterRestarted]),
        ).offer,
      expected: {
        kind: 'offered',
        banners: [
          'Kubescape has no record of the init container fetch-config, so this policy holds none of its calls and would refuse them the next time a pod starts. Add what it needs, or restart the workload (kubectl -n init rollout restart deployment/starter) and review this again once Kubescape has learned it.',
        ],
      },
    },
    {
      // The state counts no istio-init profile (ruling 27), so one Kubescape began after istio-init ran says nothing of
      // when it started watching starter's own containers: the state is started-late for fetch-config alone.
      name: "an init container with no record beside istio-init's profile begun late: the init container's banner alone",
      actual: () => {
        const named = renamed(withLabel(RECORDS.starterRestarted, 'kubescape.io/workload-container-name', 'istio-init'), `${RECORDS.starterRestarted.metadata.name}-istio-init`);
        const partial = withAnnotation(named, 'kubescape.io/completion', 'partial');
        const istioInit = { ...partial, metadata: { ...partial.metadata, uid: '66666666-2222-3333-4444-555555555555' } };
        const r = withPods(initResources('9c6c4c578'), starter, (p) => withInitContainers(p, ['istio-init']));
        const records = [...INIT_RECORDS, istioInit];
        return suggestionOf(readGeneratedPolicy(suggestedFor(lateSuggested, STARTER, 'deployment-starter', 'starter')), observedOf(r, records, starter), STARTER, profiles([RECORDS.starterRestarted, istioInit])).offer;
      },
      expected: {
        kind: 'offered',
        banners: [
          'Kubescape has no record of the init container fetch-config, so this policy holds none of its calls and would refuse them the next time a pod starts. Add what it needs, or restart the workload (kubectl -n init rollout restart deployment/starter) and review this again once Kubescape has learned it.',
        ],
      },
    },
  ]);
});

/**
 * run 3's server as a workload of `kind`, its one pod named `pod`, and the suggestion Kubescape gives it: started late,
 * as Kubescape recorded server. Its pods carry no ReplicaSet hash, and its record none either: Kubescape computes one of
 * its own only for a CronJob's, which its pods do not carry either, so it decides nothing here.
 */
function serverAs(kind: string, pod: string): Suggestion['offer'] {
  const r = withPods(trafficResources(), server, (p) => ({ ...p, name: pod, labels: { app: 'server' }, workload: { kind, name: 'server' } }));
  const record = withoutLabel(withLabel(RECORDS.server, 'kubescape.io/workload-kind', kind), 'kubescape.io/instance-template-hash');
  const workload = { namespace: 'traffic', kind, name: 'server' };
  const w = observedOf(r, replacing(TRAFFIC_RECORDS, RECORDS.server, record), `traffic/${kind}/server`);
  return suggestionOf(readGeneratedPolicy(suggestedFor(serverSuggested, workload, `${kind.toLowerCase()}-server`, 'server')), w, workload, profiles([record])).offer;
}

const STARTED_LATE_NO_COMMAND =
  'Kubescape started watching after these containers were already running. A connection opened before then and kept open is not in this policy, and this policy would refuse it when it reconnects. For a record from the start, restart the workload and review this again once Kubescape has learned it.';

// kubectl rollout restart takes a Deployment, a DaemonSet or a StatefulSet, so only those get the command: a bare Pod,
// a Job and a CronJob are restarted otherwise. Only a Deployment's pods carry the hash that tells its versions' records
// apart, and a bare Pod has one version. The Deployment's row is client's, above.
describe('the banners of a workload started late, by its kind', () => {
  rows([
    {
      name: "a DaemonSet: the restart command, and the sentence that its versions' records cannot be told apart",
      actual: () => serverAs('DaemonSet', 'server-x2c9d'),
      expected: {
        kind: 'offered',
        banners: [
          'Kubescape started watching after these containers were already running. A connection opened before then and kept open is not in this policy, and this policy would refuse it when it reconnects. For a record from the start, restart the workload (kubectl -n traffic rollout restart daemonset/server) and review this again once Kubescape has learned it.',
          "netatlas cannot tell an earlier version's records apart for a DaemonSet: the rules may include calls of an earlier version.",
        ],
      },
    },
    {
      name: "a StatefulSet: the restart command, and the sentence that its versions' records cannot be told apart",
      actual: () => serverAs('StatefulSet', 'server-0'),
      expected: {
        kind: 'offered',
        banners: [
          'Kubescape started watching after these containers were already running. A connection opened before then and kept open is not in this policy, and this policy would refuse it when it reconnects. For a record from the start, restart the workload (kubectl -n traffic rollout restart statefulset/server) and review this again once Kubescape has learned it.',
          "netatlas cannot tell an earlier version's records apart for a StatefulSet: the rules may include calls of an earlier version.",
        ],
      },
    },
    {
      name: 'a bare Pod: no restart command, and no sentence about versions, since it has one',
      actual: () => serverAs('Pod', 'server'),
      expected: { kind: 'offered', banners: [STARTED_LATE_NO_COMMAND] },
    },
    {
      name: "a Job: no restart command, and the sentence that its versions' records cannot be told apart",
      actual: () => serverAs('Job', 'server-x2c9d'),
      expected: { kind: 'offered', banners: [STARTED_LATE_NO_COMMAND, "netatlas cannot tell an earlier version's records apart for a Job: the rules may include calls of an earlier version."] },
    },
    {
      name: "a CronJob: no restart command, and the sentence that its versions' records cannot be told apart",
      actual: () => serverAs('CronJob', 'server-29412345-x2c9d'),
      expected: {
        kind: 'offered',
        banners: [STARTED_LATE_NO_COMMAND, "netatlas cannot tell an earlier version's records apart for a CronJob: the rules may include calls of an earlier version."],
      },
    },
    {
      // The init container's banner gives the same command, so a Job's has none either.
      name: "a Job whose init container has no record: the init container's banner without a restart command",
      actual: () => {
        const r = withPods(initResources('9c6c4c578'), starter, (p) => ({ ...p, name: 'starter-x2c9d', labels: { app: 'starter' }, workload: { kind: 'Job', name: 'starter' } }));
        const record = withoutLabel(withLabel(RECORDS.starterRestarted, 'kubescape.io/workload-kind', 'Job'), 'kubescape.io/instance-template-hash');
        const workload = { namespace: 'init', kind: 'Job', name: 'starter' };
        const w = observedOf(r, replacing(INIT_RECORDS, RECORDS.starterRestarted, record), 'init/Job/starter');
        return suggestionOf(readGeneratedPolicy(suggestedFor(lateSuggested, workload, 'job-starter', 'starter')), w, workload, profiles([record])).offer;
      },
      expected: {
        kind: 'offered',
        banners: [
          'Kubescape has no record of the init container fetch-config, so this policy holds none of its calls and would refuse them the next time a pod starts. Add what it needs, or restart the workload and review this again once Kubescape has learned it.',
          "netatlas cannot tell an earlier version's records apart for a Job: the rules may include calls of an earlier version.",
        ],
      },
    },
  ]);
});

// The sentence under the page's title: what Kubescape built the policy from, and over how long it learned the workload.
// A record Kubescape began after its containers started was not learned from their start, so its sentence says from
// when Kubescape started watching. A policy that is not offered has its reason in that place.
describe('where the policy comes from', () => {
  rows([
    {
      name: 'complete: learned from each container start, for the window of its record',
      actual: () => sourceSentence(observedOf(trafficResources(), TRAFFIC_RECORDS, late)),
      expected:
        "Kubescape built this from the connections it saw while it learned this workload: 5m from each container's start. A call made less often than that, or first made after it, is not in it, and this policy would refuse it.",
    },
    {
      name: 'started late: learned from when Kubescape started watching each container',
      actual: () => sourceSentence(observedOf(trafficResources(), TRAFFIC_RECORDS, client)),
      expected:
        'Kubescape built this from the connections it saw while it learned this workload: 5m from when it started watching each container. A call made less often than that, or first made after it, is not in it, and this policy would refuse it.',
    },
    {
      // The window is the record's own, as Kubescape's learning-period label writes it.
      name: 'the window is the one the record gives',
      actual: () => sourceSentence({ state: { kind: 'complete' }, window: '24h' }),
      expected:
        "Kubescape built this from the connections it saw while it learned this workload: 24h from each container's start. A call made less often than that, or first made after it, is not in it, and this policy would refuse it.",
    },
    {
      name: 'still learning: no sentence, since the policy is not offered',
      actual: () => sourceSentence(observedOf(trafficResources(), replacing(TRAFFIC_RECORDS, RECORDS.server, SERVER_LEARNING), server)),
      expected: null,
    },
    {
      name: 'not recorded: no sentence, since the policy is not offered',
      actual: () => {
        const r = withPods(trafficResources(), client, (p) => withAppContainers(p, ['to-server', 'recommender', 'outside-http', 'outside-tcp', 'extra']));
        return sourceSentence(observedOf(r, [...TRAFFIC_RECORDS, EXTRA_FAILED], client));
      },
      expected: null,
    },
    {
      name: 'no record: no sentence, since the policy is not offered',
      actual: () => sourceSentence(observedOf(trafficResources(), without(TRAFFIC_RECORDS, ...RUN_3_CLIENT, RECORDS.clientRun1), client)),
      expected: null,
    },
  ]);
});

/** The record as storage holds it after it was written again. */
const writtenAgain = <T extends { readonly metadata: object }>(record: T, resourceVersion: string): T => ({ ...record, metadata: { ...record.metadata, resourceVersion } });
/** The record deleted and created again under a new uid, at the resourceVersion given: storage counts a new object's writes from 1. */
const createdAgain = <T extends { readonly metadata: object }>(record: T, uid: string, resourceVersion: string): T => ({ ...record, metadata: { ...record.metadata, uid, resourceVersion } });

// client's profiles as the key names them, `<uid>/<resourceVersion>` (ruling 18), as the fixtures hold them.
const RUN_3_HTTP = '22ba5a93-b2fd-458b-910a-3d9a5db9ddfc/3';
const RUN_3_TCP = 'd5d797bd-8313-4535-92be-a89cfaa912f8/5';
const RUN_3_RECOMMENDER = '4bf41448-5771-4959-9678-ae55e5f4b43b/2';
const RUN_3_TO_SERVER = '7b64dfac-858b-455f-8de6-c16b06201fb6/2';
const RUN_1_HTTP = '3e1c1c24-3102-41eb-a729-7efec1da20e4/3';

// The page asks the reader for client's suggestion at this key (DetailsReader.generatedPolicy), which keeps a read one
// until the key changes. Ruling 17: storage builds the suggestion from every profile of the workload, an earlier
// version's too, so the key holds each one, by the profile's name. Ruling 18: each by its uid and resourceVersion, as
// the profile reader keeps them, since a profile deleted and created again counts its writes from 1 again. In TRAFFIC_RECORDS client has run
// 3's four profiles (ReplicaSet 7bd77d9764: outside-http, outside-tcp, recommender, to-server) and run 1's outside-http
// (ReplicaSet c674bbff4), which no running pod's hash names.
describe("the key client's suggestion is kept by", () => {
  const profilesOf = (records: readonly unknown[]) => {
    const r = trafficResources();
    return workloadProfiles(r, clusterGraph(r), dataOf(records), client);
  };
  const keyOf = (records: readonly unknown[]) => suggestionKey(profilesOf(records));
  const namesOf = (list: readonly ProfileRecord[]) => list.map((p) => p.record.name);

  rows([
    {
      // suggestionOf still judges the rules by the running version's profiles alone.
      name: "client's profiles: the running version's four, and run 1's apart from them",
      actual: () => {
        const { current, earlier } = profilesOf(TRAFFIC_RECORDS);
        return { current: namesOf(current), earlier: namesOf(earlier) };
      },
      expected: {
        current: [
          'replicaset-client-7bd77d9764-outside-http-52f3-d429',
          'replicaset-client-7bd77d9764-outside-tcp-5b4e-9282',
          'replicaset-client-7bd77d9764-recommender-847f-8aa0',
          'replicaset-client-7bd77d9764-to-server-9ac2-7728',
        ],
        earlier: ['replicaset-client-c674bbff4-outside-http-a1bb-e4dd'],
      },
    },
    {
      name: "the uids and resourceVersions of all five of client's profiles, by name, run 1's last",
      actual: () => keyOf(TRAFFIC_RECORDS),
      expected: `${RUN_3_HTTP},${RUN_3_TCP},${RUN_3_RECOMMENDER},${RUN_3_TO_SERVER},${RUN_1_HTTP}`,
    },
    {
      name: 'another key once a profile of the running version is written again',
      actual: () => keyOf(replacing(TRAFFIC_RECORDS, RECORDS.clientOutsideTcp, writtenAgain(RECORDS.clientOutsideTcp, '6'))),
      expected: `${RUN_3_HTTP},d5d797bd-8313-4535-92be-a89cfaa912f8/6,${RUN_3_RECOMMENDER},${RUN_3_TO_SERVER},${RUN_1_HTTP}`,
    },
    {
      name: "another key once run 1's profile is written again",
      actual: () => keyOf(replacing(TRAFFIC_RECORDS, RECORDS.clientRun1, writtenAgain(RECORDS.clientRun1, '4'))),
      expected: `${RUN_3_HTTP},${RUN_3_TCP},${RUN_3_RECOMMENDER},${RUN_3_TO_SERVER},3e1c1c24-3102-41eb-a729-7efec1da20e4/4`,
    },
    {
      // Storage deletes an earlier version's profiles within 6 hours, and its suggestion then loses their rules.
      name: "another key once storage deletes run 1's profile",
      actual: () => keyOf(without(TRAFFIC_RECORDS, RECORDS.clientRun1)),
      expected: `${RUN_3_HTTP},${RUN_3_TCP},${RUN_3_RECOMMENDER},${RUN_3_TO_SERVER}`,
    },
    {
      name: 'the same key when a profile of another workload is written again',
      actual: () => keyOf(replacing(TRAFFIC_RECORDS, RECORDS.server, writtenAgain(RECORDS.server, '9'))),
      expected: `${RUN_3_HTTP},${RUN_3_TCP},${RUN_3_RECOMMENDER},${RUN_3_TO_SERVER},${RUN_1_HTTP}`,
    },
    {
      // Ruling 18: at the same resourceVersion, only the uid tells the new profile from the deleted one.
      name: 'another key once a profile is deleted and created again under a new uid at the same resourceVersion',
      actual: () => keyOf(replacing(TRAFFIC_RECORDS, RECORDS.clientOutsideTcp, createdAgain(RECORDS.clientOutsideTcp, '0f6a3c1e-5b2d-4e8f-9a7c-1d2e3f4a5b6c', '5'))),
      expected: `${RUN_3_HTTP},0f6a3c1e-5b2d-4e8f-9a7c-1d2e3f4a5b6c/5,${RUN_3_RECOMMENDER},${RUN_3_TO_SERVER},${RUN_1_HTTP}`,
    },
    {
      // By the profile's name across the running version's and the earlier ones, not the running version's first.
      name: "a profile of run 1 whose name sorts before run 3's comes first in the key",
      actual: () => keyOf(replacing(TRAFFIC_RECORDS, RECORDS.clientRun1, renamed(RECORDS.clientRun1, 'replicaset-client-0a1b2c3d4-outside-http-a1bb-e4dd'))),
      expected: `${RUN_1_HTTP},${RUN_3_HTTP},${RUN_3_TCP},${RUN_3_RECOMMENDER},${RUN_3_TO_SERVER}`,
    },
    {
      name: 'the same key for the same profiles listed in another order',
      actual: () => {
        const { current, earlier } = profilesOf(TRAFFIC_RECORDS);
        return suggestionKey({ current: [...current].reverse(), earlier: [...earlier].reverse() });
      },
      expected: `${RUN_3_HTTP},${RUN_3_TCP},${RUN_3_RECOMMENDER},${RUN_3_TO_SERVER},${RUN_1_HTTP}`,
    },
  ]);
});
