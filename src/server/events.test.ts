import { afterEach, expect, it, vi } from 'vitest';
import type { FindingsSnapshot } from '@/model/findings-status';
import type { TrafficSnapshot } from '@/model/traffic-status';
import { eventsResponse, eventStream } from './events';
import type { ClusterConfig } from './registry';
import { createStore, type Store } from './store';

const config = (name: string): ClusterConfig => ({ name, login: { type: 'inCluster' }, istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' } });
const twoClusters = (): Store => createStore({ clusters: [config('atlas-a'), config('atlas-b')] });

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
const RETRY = 'retry: 3000\n\n';
const CHANGE_A = 'event: change\ndata: {"cluster":"atlas-a"}\n\n';
const CHANGE_B = 'event: change\ndata: {"cluster":"atlas-b"}\n\n';

// The traffic changes come from atlas-a and the findings changes from atlas-b, so each event names which
// it is. Each stream is opened as a page opens it, with the query the page sends to GET /api/events.
it.each<[string, string, string]>([
  ["the editor's and the policy list's stream leaves traffic and findings out", '', `${RETRY}${CHANGE_A}`],
  ['a stream that shows traffic carries its changes', '?traffic=1', `${RETRY}${CHANGE_A}${CHANGE_A}`],
  ['a stream that shows findings carries their changes', '?findings=1', `${RETRY}${CHANGE_B}${CHANGE_A}`],
])('a stream carries traffic and findings changes only when it asks for them %#: %s', async (_name, query, expected) => {
  const store = createStore({ clusters: [{ ...config('atlas-a'), prometheus: { url: 'http://127.0.0.1:9090', auth: { type: 'none' } } }, config('atlas-b')] });
  // Both sources answer before the stream opens, so the updates the stream hears change figures and a
  // reason only, each source still in the same state.
  store.updateTraffic('atlas-a', TRAFFIC);
  store.updateFindings('atlas-b', FINDINGS);
  const abort = new AbortController();
  const res = eventsResponse(store, `http://netatlas.test/api/events${query}`, abort.signal);
  store.updateTraffic('atlas-a', TRAFFIC_LATER);
  store.updateFindings('atlas-b', FINDINGS_LATER);
  store.update('atlas-a', { synced: true });
  abort.abort();
  expect(await res.text()).toBe(expected);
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

it.each<[string, Store | undefined, string, (string | number | null)[]]>([
  ['one known cluster streams', twoClusters(), 'http://netatlas.test/api/events?cluster=atlas-a', [200, 'text/event-stream', 'no-cache, no-transform', 'no']],
  ['no cluster streams them all', twoClusters(), 'http://netatlas.test/api/events', [200, 'text/event-stream', 'no-cache, no-transform', 'no']],
  ['an unknown cluster is not found', twoClusters(), 'http://netatlas.test/api/events?cluster=atlas-z', [404, 'text/plain;charset=UTF-8', null, null]],
  ['before register() has made the store', undefined, 'http://netatlas.test/api/events', [503, 'text/plain;charset=UTF-8', null, null]],
])('GET /api/events %#: %s', (_name, store, url, expected) => {
  const abort = new AbortController();
  const res = eventsResponse(store, url, abort.signal);
  abort.abort();
  expect([res.status, res.headers.get('Content-Type'), res.headers.get('Cache-Control'), res.headers.get('X-Accel-Buffering')]).toStrictEqual(expected);
});
