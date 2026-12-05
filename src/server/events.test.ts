import { afterEach, expect, it, vi } from 'vitest';
import type { ClusterAlerts } from '@/model/alerts-status';
import type { ConnectionsPoll } from '@/model/connections-status';
import type { FindingsSnapshot } from '@/model/findings-status';
import { alertAt, ATLAS_B_READ } from '@/model/fixtures/alerts';
import type { TrafficSnapshot } from '@/model/traffic-status';
import { eventsResponse, eventStream } from './events';
import { findingsSink } from './findings';
import type { ClusterConfig } from './registry';
import { createStore, type Store } from './store';

const config = (name: string): ClusterConfig => ({ name, login: { type: 'inCluster' }, istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' } });
const twoClusters = (): Store => createStore({ clusters: [config('atlas-a'), config('atlas-b')] });
/** A stream's session that stays signed in for as long as the row runs. */
const SIGNED_IN = () => true;

afterEach(() => {
  vi.useRealTimers();
});

it.each<[string, string | null, string]>([
  ['one cluster sends only its own changes', 'atlas-a', 'retry: 3000\n\nevent: change\ndata: {"cluster":"atlas-a"}\n\n'],
  ['all clusters send every change', null, 'retry: 3000\n\nevent: change\ndata: {"cluster":"atlas-b"}\n\nevent: change\ndata: {"cluster":"atlas-a"}\n\n'],
])('eventStream %#: %s, and stops listening once aborted', async (_name, cluster, expected) => {
  const store = twoClusters();
  const abort = new AbortController();
  const stream = eventStream(store, cluster, abort.signal);
  store.update('atlas-b', { synced: true });
  store.update('atlas-a', { synced: true });
  abort.abort();
  // A listener left behind would write to the closed stream and throw here.
  store.update('atlas-a', { synced: false });
  expect(await new Response(stream).text()).toBe(expected);
});

const TRAFFIC: TrafficSnapshot = {
  status: { state: 'reachable', since: new Date('2026-11-28T10:00:00Z'), lastSeen: new Date('2026-11-28T10:00:00Z') },
  clusterDomain: 'cluster.local',
};
/** TRAFFIC 30 s later: the source still reachable, only its last answer newer. */
const TRAFFIC_LATER: TrafficSnapshot = { ...TRAFFIC, status: { state: 'reachable', since: new Date('2026-11-28T10:00:00Z'), lastSeen: new Date('2026-11-28T10:00:30Z') } };
const FINDINGS: Extract<FindingsSnapshot, { state: 'unavailable' }> = { state: 'unavailable', since: new Date('2026-11-28T10:00:00Z'), reason: "Kubescape's storage did not answer", last: null };
/** FINDINGS a minute later: Kubescape still not answering, for another reason. */
const FINDINGS_LATER: FindingsSnapshot = { ...FINDINGS, reason: 'the API server answered 500' };
/** A read of the connections Kubescape saw: one profile it could not read, too large for netatlas's GET. */
const CONNECTIONS: Extract<ConnectionsPoll, { kind: 'read' }> = {
  kind: 'read',
  at: new Date('2026-11-28T10:00:00Z'),
  data: {
    profiles: [],
    unreadable: [
      {
        kind: 'unreadable',
        record: { namespace: 'traffic', name: 'replicaset-client-7bd77d9764-outside-http-52f3-d429' },
        subject: { namespace: 'traffic', kind: 'deployment', name: 'client' },
        container: 'outside-http',
        reason: 'too large to read',
      },
    ],
    read: { bytes: 4096, ms: 30 },
  },
};
/** CONNECTIONS 5 minutes later: Kubescape still read, the profile it could not read gone. */
const CONNECTIONS_LATER: ConnectionsPoll = { ...CONNECTIONS, at: new Date('2026-11-28T10:05:00Z'), data: { ...CONNECTIONS.data, unreadable: [] } };
/** What the store keeps of atlas-b's alerts after a poll at 10:00: one alert. */
const ALERTS: ClusterAlerts = { read: ATLAS_B_READ, failed: null, since: '2026-12-05T10:00:00.000Z', alerts: [alertAt('2026-12-05T09:59:00.000Z', 1)], cut: false };
/** ALERTS a minute later: one more alert read. */
const ALERTS_LATER: ClusterAlerts = { ...ALERTS, read: { ...ATLAS_B_READ, at: '2026-12-05T10:01:00.000Z' }, alerts: [alertAt('2026-12-05T10:00:30.000Z', 2), ...ALERTS.alerts] };
/** Hands atlas-b's Kubescape sink a connections poll, as the source does. */
const connectionsPoll = (store: Store, poll: ConnectionsPoll) => findingsSink(store, 'atlas-b').update({ kind: 'connections', poll });
const RETRY = 'retry: 3000\n\n';
const CHANGE_A = 'event: change\ndata: {"cluster":"atlas-a"}\n\n';
const CHANGE_B = 'event: change\ndata: {"cluster":"atlas-b"}\n\n';

// The traffic changes come from atlas-a and the findings, connections and alerts changes from atlas-b, so each event
// names which it is. Each stream is opened as a page opens it, with the query the page sends to GET /api/events.
it.each<[string, string, string]>([
  ["the editor's and the policy list's stream leaves traffic, findings and connections out", '', `${RETRY}${CHANGE_A}`],
  ['a stream that shows traffic carries its changes', '?traffic=1', `${RETRY}${CHANGE_A}${CHANGE_A}`],
  ['a stream that shows findings carries their changes', '?findings=1', `${RETRY}${CHANGE_B}${CHANGE_A}`],
  ['a stream that shows connections carries their changes', '?connections=1', `${RETRY}${CHANGE_B}${CHANGE_A}`],
  ['a stream that shows alerts carries their changes', '?alerts=1', `${RETRY}${CHANGE_B}${CHANGE_A}`],
])('a stream carries traffic, findings, connections and alerts changes only when it asks for them %#: %s', async (_name, query, expected) => {
  const store = createStore({ clusters: [{ ...config('atlas-a'), prometheus: { url: 'http://127.0.0.1:9090', auth: { type: 'none' } } }, config('atlas-b')] });
  // Every source answers before the stream opens, so the updates the stream hears change figures, a reason
  // or the profiles only, each source still in the same state.
  store.updateTraffic('atlas-a', TRAFFIC);
  store.updateFindings('atlas-b', FINDINGS);
  connectionsPoll(store, CONNECTIONS);
  store.updateAlerts('atlas-b', ALERTS);
  const abort = new AbortController();
  const res = eventsResponse(store, `http://netatlas.test/api/events${query}`, abort.signal, SIGNED_IN);
  store.updateTraffic('atlas-a', TRAFFIC_LATER);
  store.updateFindings('atlas-b', FINDINGS_LATER);
  connectionsPoll(store, CONNECTIONS_LATER);
  store.updateAlerts('atlas-b', ALERTS_LATER);
  store.update('atlas-a', { synced: true });
  abort.abort();
  expect(await res.text()).toBe(expected);
});

// A page passes the store's version it was rendered from as `since`. A change made between that render and the
// stream's subscribing would otherwise never reach the page, so a stream given another version sends one change
// at once; it names the stream's cluster, or none for the stream of every cluster, since the version does not say
// which cluster moved.
const CHANGE_ANY = 'event: change\ndata: {"cluster":null}\n\n';

it.each<[string, (store: Store) => string, string]>([
  ["the store's version: nothing at once, as today", (store) => `?since=${store.version()}`, `${RETRY}${CHANGE_A}`],
  ['another version: one change at once, before the change that follows', () => '?since=a-page-rendered-before-a-change', `${RETRY}${CHANGE_ANY}${CHANGE_A}`],
  ['no version: nothing at once, as today', () => '', `${RETRY}${CHANGE_A}`],
])('a stream given %#: %s', async (_name, query, expected) => {
  const store = twoClusters();
  store.update('atlas-b', { synced: true });
  const abort = new AbortController();
  const res = eventsResponse(store, `http://netatlas.test/api/events${query(store)}`, abort.signal, SIGNED_IN);
  // Announced right after the subscribing: sent once, neither lost nor doubled by the version check.
  store.update('atlas-a', { synced: true });
  abort.abort();
  expect(await res.text()).toBe(expected);
});

it("a cluster's stream given another version names its cluster in the change it sends at once", async () => {
  const store = twoClusters();
  const abort = new AbortController();
  const res = eventsResponse(store, 'http://netatlas.test/api/events?cluster=atlas-b&since=a-page-rendered-before-a-change', abort.signal, SIGNED_IN);
  abort.abort();
  expect(await res.text()).toBe(`${RETRY}${CHANGE_B}`);
});

// The change sent at once is for a change this stream would have been sent: another cluster's change, or a traffic
// or findings poll the page does not show, would only render the page again for nothing.
const PROMETHEUS = { url: 'http://127.0.0.1:9090', auth: { type: 'none' as const } };

it.each<[string, string, (store: Store) => void, string]>([
  ["another cluster's change", '?cluster=atlas-a', (store) => store.update('atlas-b', { synced: true }), RETRY],
  ["the stream's own cluster's change", '?cluster=atlas-a', (store) => store.update('atlas-a', { synced: true }), `${RETRY}${CHANGE_A}`],
  ['a traffic change, to a stream that does not show traffic', '?cluster=atlas-a', (store) => store.updateTraffic('atlas-a', TRAFFIC_LATER), RETRY],
  ['a traffic change, to a stream that shows traffic', '?cluster=atlas-a&traffic=1', (store) => store.updateTraffic('atlas-a', TRAFFIC_LATER), `${RETRY}${CHANGE_A}`],
  ['a findings change, to a stream that does not show findings', '?cluster=atlas-b', (store) => store.updateFindings('atlas-b', FINDINGS_LATER), RETRY],
  ['a findings change, to a stream that shows findings', '?cluster=atlas-b&findings=1', (store) => store.updateFindings('atlas-b', FINDINGS_LATER), `${RETRY}${CHANGE_B}`],
  ['a connections change, to a stream that does not show connections', '?cluster=atlas-b', (store) => connectionsPoll(store, CONNECTIONS_LATER), RETRY],
  ['a connections change, to a stream that shows connections', '?cluster=atlas-b&connections=1', (store) => connectionsPoll(store, CONNECTIONS_LATER), `${RETRY}${CHANGE_B}`],
  ['an alerts change, to a stream that does not show alerts', '?cluster=atlas-b', (store) => store.updateAlerts('atlas-b', ALERTS_LATER), RETRY],
  ['an alerts change, to a stream that shows alerts', '?cluster=atlas-b&alerts=1', (store) => store.updateAlerts('atlas-b', ALERTS_LATER), `${RETRY}${CHANGE_B}`],
  ["any cluster's change, to the stream of every cluster", '', (store) => store.update('atlas-b', { synced: true }), `${RETRY}${CHANGE_ANY}`],
  ["a traffic change, to the stream of every cluster that does not show traffic", '', (store) => store.updateTraffic('atlas-a', TRAFFIC_LATER), RETRY],
])('a change between the render and the subscribing %#: %s', async (_name, query, change, expected) => {
  const store = createStore({ clusters: [{ ...config('atlas-a'), prometheus: PROMETHEUS }, config('atlas-b')] });
  // Every source answers before the page renders, so the changes in the gap keep each source in its state.
  store.updateTraffic('atlas-a', TRAFFIC);
  store.updateFindings('atlas-b', FINDINGS);
  connectionsPoll(store, CONNECTIONS);
  store.updateAlerts('atlas-b', ALERTS);
  const since = store.version();
  change(store);
  const abort = new AbortController();
  const res = eventsResponse(store, `http://netatlas.test/api/events${query}${query ? '&' : '?'}since=${since}`, abort.signal, SIGNED_IN);
  abort.abort();
  expect(await res.text()).toBe(expected);
});

// A pod that started again made a new store: the page's version names the old one, whatever its count.
it("a version from another store sends one change at once, though the stream's cluster did not change", async () => {
  const since = twoClusters().version();
  const store = twoClusters();
  const abort = new AbortController();
  const res = eventsResponse(store, `http://netatlas.test/api/events?cluster=atlas-a&since=${since}`, abort.signal, SIGNED_IN);
  abort.abort();
  expect(await res.text()).toBe(`${RETRY}${CHANGE_A}`);
});

it('sends a ping every 25 s, so proxies keep the connection open', async () => {
  vi.useFakeTimers();
  const abort = new AbortController();
  const stream = eventStream(twoClusters(), null, abort.signal);
  vi.advanceTimersByTime(50_000);
  abort.abort();
  vi.advanceTimersByTime(25_000);
  expect(await new Response(stream).text()).toBe('retry: 3000\n\n: ping\n\n: ping\n\n');
});

// The route checks the session once, when the stream opens; the stream then asks again as it runs, so a session that
// ends, signed out, changed password or 12 hours, stops sending changes within 30 s.
it.each<[string, boolean, number, boolean]>([
  ['a stream whose session ends is closed 30,000 ms on', false, 30_000, true],
  ['a stream whose session goes on is still open 90,000 ms on', true, 90_000, false],
])('%s', async (_name, signedInAfterOpening, ms, closed) => {
  // setImmediate stays real, to let the read of a closed stream settle.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  let signedIn = true;
  const abort = new AbortController();
  const res = eventsResponse(twoClusters(), 'http://netatlas.test/api/events', abort.signal, () => signedIn);
  let ended = false;
  const read = res.text().then(() => {
    ended = true;
  });
  signedIn = signedInAfterOpening;
  await vi.advanceTimersByTimeAsync(ms);
  await new Promise<void>((resolve) => setImmediate(resolve));
  const endedThen = ended;
  // Ends an open stream too, so no row waits on it.
  abort.abort();
  await read;
  expect(endedThen).toBe(closed);
});

it.each<[string, Store | undefined, string, (string | number | null)[]]>([
  ['one known cluster streams', twoClusters(), 'http://netatlas.test/api/events?cluster=atlas-a', [200, 'text/event-stream', 'no-cache, no-transform', 'no']],
  ['no cluster streams them all', twoClusters(), 'http://netatlas.test/api/events', [200, 'text/event-stream', 'no-cache, no-transform', 'no']],
  ['an unknown cluster is not found', twoClusters(), 'http://netatlas.test/api/events?cluster=atlas-z', [404, 'text/plain;charset=UTF-8', null, null]],
  ['before register() has made the store', undefined, 'http://netatlas.test/api/events', [503, 'text/plain;charset=UTF-8', null, null]],
])('GET /api/events %#: %s', (_name, store, url, expected) => {
  const abort = new AbortController();
  const res = eventsResponse(store, url, abort.signal, SIGNED_IN);
  abort.abort();
  expect([res.status, res.headers.get('Content-Type'), res.headers.get('Cache-Control'), res.headers.get('X-Accel-Buffering')]).toStrictEqual(expected);
});
