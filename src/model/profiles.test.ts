import { expect, it } from 'vitest';
import { withAnnotation } from './fixtures/findings';
import clientOutsideHttp from './fixtures/kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-outside-http-52f3-d429.json';
import clientOutsideHttpListed from './fixtures/kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-outside-http-52f3-d429.list-item.json';
import clientOutsideTcp from './fixtures/kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-outside-tcp-5b4e-9282.json';
import clientToServer from './fixtures/kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-to-server-9ac2-7728.json';
import late from './fixtures/kubescape/containerprofiles.traffic.replicaset-late-66dbd65747-app-2a31-0f7a.json';
import server from './fixtures/kubescape/containerprofiles.traffic.replicaset-server-bd67554f-server-47ee-0c74.json';
import type { RecordRead } from './kubescape';
import { connectionsData, isShortLivedCopy, readProfile, type ProfileRecord } from './profiles';

const RECORD = { namespace: 'traffic', name: 'replicaset-client-7bd77d9764-outside-http-52f3-d429' };
const SUBJECT = { namespace: 'traffic', kind: 'deployment', name: 'client' };

/** client's outside-http container as a GET of its profile answers it: kube-dns, and the outside address by its name. */
const CLIENT_OUTSIDE_HTTP: ProfileRecord = {
  uid: '22ba5a93-b2fd-458b-910a-3d9a5db9ddfc',
  resourceVersion: '3',
  record: RECORD,
  subject: SUBJECT,
  container: 'outside-http',
  templateHash: '7bd77d9764',
  learningPeriod: '5m',
  status: 'completed',
  completion: 'partial',
  created: '2026-11-29T11:32:22Z',
  ingress: [],
  egress: [
    {
      type: 'internal',
      podSelector: { matchLabels: { 'k8s-app': 'kube-dns' } },
      namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'kube-system' } },
      ipAddress: null,
      dns: null,
      dnsNames: [],
      ports: [{ protocol: 'UDP', port: 53 }],
    },
    {
      type: 'external',
      podSelector: null,
      namespaceSelector: null,
      ipAddress: '172.18.0.3',
      dns: 'outside-http.example.',
      dnsNames: ['outside-http.example.'],
      ports: [{ protocol: 'TCP', port: 8080 }],
    },
  ],
};

/** The profile with its egress written as something other than a list. */
const egressNotAList = { ...clientOutsideHttp, spec: { ...clientOutsideHttp.spec, egress: 'not a list' } };

// Kubescape writes an empty address, an empty name and a missing list as "" and null; netatlas reads them as none.
it.each<[string, unknown, RecordRead<ProfileRecord>]>([
  ['a GET of a profile', clientOutsideHttp, { kind: 'read', value: CLIENT_OUTSIDE_HTTP }],
  // A plain list answers every profile with its spec emptied, so the item names the profile and holds no connection.
  // Its template hash says which version of the workload it is of, as a read profile's does.
  ['its plain list item', clientOutsideHttpListed, { kind: 'emptied', record: RECORD, subject: SUBJECT, container: 'outside-http', templateHash: '7bd77d9764' }],
  // The labels still name what the profile is about, so the row it belongs to says cannot read.
  [
    'a profile whose egress is not a list',
    egressNotAList,
    { kind: 'unreadable', record: RECORD, subject: SUBJECT, container: 'outside-http', templateHash: '7bd77d9764', reason: 'its spec.egress is not a list' },
  ],
])('readProfile %#: %s', (_name, item, expected) => expect(readProfile(item)).toStrictEqual(expected));

/** A read as its learning period and its counts of connections; anything else whole. */
const counts = (r: RecordRead<ProfileRecord>): unknown =>
  r.kind === 'read' ? { kind: r.kind, learningPeriod: r.value.learningPeriod, egress: r.value.egress.length, ingress: r.value.ingress.length } : r;

it.each<[string, unknown, unknown]>([
  ['a profile of only ingress, with its own learning period', server, { kind: 'read', learningPeriod: '2m', egress: 0, ingress: 1 }],
  // A GET answers the whole spec: its lists of connections are null when the container made no call and took none,
  // as a list item's are, but the profile is read, with no connection.
  ['a profile that saw no connection', late, { kind: 'read', learningPeriod: '5m', egress: 0, ingress: 0 }],
])('reads %s', (_name, item, expected) => expect(counts(readProfile(item))).toStrictEqual(expected));

// The poll keeps every profile of the cluster in memory between its reads, so it keeps only the fields the connections
// read; what a container ran and opened is read when a workload's Behaviour tab asks for it, never kept here.
it("the poll's record keeps only what the connections need", () => {
  const r = readProfile(clientOutsideTcp);

  expect(r.kind === 'read' ? Object.keys(r.value) : r).toStrictEqual([
    'uid',
    'resourceVersion',
    'record',
    'subject',
    'container',
    'templateHash',
    'learningPeriod',
    'status',
    'completion',
    'created',
    'ingress',
    'egress',
  ]);
});

// While a profile learns, the list also holds short-lived copies of it, which carry this annotation; netatlas skips them.
it.each<[string, unknown, boolean]>([
  ['a copy, which carries kubescape.io/report-series-id', withAnnotation(clientOutsideHttpListed, 'kubescape.io/report-series-id', 'x'), true],
  ['the profile itself', clientOutsideHttpListed, false],
])('isShortLivedCopy %#: %s', (_name, item, expected) => expect(isShortLivedCopy(item)).toBe(expected));

// Sorted, two reads of the same profiles compare equal whatever order storage answered in. The order given is neither the
// sorted one nor its reverse, and sorting by container alone would put server between client's two containers.
it('sorts the profiles by namespace, name and container, and keeps the ones it cannot read and the figures of the list', () => {
  const data = connectionsData([readProfile(clientToServer), readProfile(server), readProfile(egressNotAList), readProfile(clientOutsideHttp)], { bytes: 2048, ms: 12 });

  expect({ profiles: data.profiles.map((p) => `${p.subject.namespace}/${p.subject.name}/${p.container}`), unreadable: data.unreadable, read: data.read }).toStrictEqual({
    profiles: ['traffic/client/outside-http', 'traffic/client/to-server', 'traffic/server/server'],
    unreadable: [{ kind: 'unreadable', record: RECORD, subject: SUBJECT, container: 'outside-http', templateHash: '7bd77d9764', reason: 'its spec.egress is not a list' }],
    read: { bytes: 2048, ms: 12 },
  });
});
