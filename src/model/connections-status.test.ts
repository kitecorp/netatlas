import { describe, expect, it } from 'vitest';
import { connectionsChanged, reduceConnections, type ConnectionsPoll, type ConnectionsSnapshot } from './connections-status';
import clientOutsideHttp from './fixtures/kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-outside-http-52f3-d429.json';
import server from './fixtures/kubescape/containerprofiles.traffic.replicaset-server-bd67554f-server-47ee-0c74.json';
import { connectionsData, readProfile } from './profiles';

const t1 = new Date('2026-11-29T10:00:00Z');
const t2 = new Date('2026-11-29T10:05:00Z');
const t3 = new Date('2026-11-29T10:10:00Z');

const NOT_ANSWERING = "Kubescape's storage did not answer";
const ANSWERED_500 = 'the API server answered 500';

const BOTH = [readProfile(clientOutsideHttp), readProfile(server)];
const READ: Extract<ConnectionsPoll, { kind: 'read' }> = { kind: 'read', at: t1, data: connectionsData(BOTH, { bytes: 4096, ms: 30 }) };
const read1: Extract<ConnectionsSnapshot, { state: 'read' }> = { state: 'read', at: t1, data: READ.data };
const unavailable2: Extract<ConnectionsSnapshot, { state: 'unavailable' }> = { state: 'unavailable', since: t2, reason: NOT_ANSWERING, last: { at: t1, data: read1.data } };

/**
 * A read as its time and its count of profiles, a source not answering as its reason and the time of the connections it
 * keeps; any other state whole, so a row also sees that no connections were kept.
 */
function summary(s: ConnectionsSnapshot): unknown {
  switch (s.state) {
    case 'read':
      return { state: s.state, at: s.at, profiles: s.data.profiles.length };
    case 'unavailable':
      return { state: s.state, since: s.since, reason: s.reason, lastAt: s.last ? s.last.at : null };
    default:
      return s;
  }
}

// The rows of reduceFindings, for the connections Kubescape saw, and the state findings do not have.
describe('reduceConnections', () => {
  it.each<[string, ConnectionsSnapshot, ConnectionsPoll, Record<string, unknown>]>([
    ['the first read', { state: 'connecting' }, READ, { state: 'read', at: t1, profiles: 2 }],
    ['not answering keeps the last connections', read1, { kind: 'failed', at: t2, reason: NOT_ANSWERING }, { state: 'unavailable', since: t2, reason: NOT_ANSWERING, lastAt: t1 }],
    ['still not answering keeps since', unavailable2, { kind: 'failed', at: t3, reason: NOT_ANSWERING }, { state: 'unavailable', since: t2, reason: NOT_ANSWERING, lastAt: t1 }],
    ['not answering from the start has no connections to keep', { state: 'connecting' }, { kind: 'failed', at: t1, reason: NOT_ANSWERING }, { state: 'unavailable', since: t1, reason: NOT_ANSWERING, lastAt: null }],
    ['a second failure gives its own reason and keeps since', unavailable2, { kind: 'failed', at: t3, reason: ANSWERED_500 }, { state: 'unavailable', since: t2, reason: ANSWERED_500, lastAt: t1 }],
    ['a read after not answering replaces it', unavailable2, { ...READ, at: t3 }, { state: 'read', at: t3, profiles: 2 }],
    ['removed: the connections go at once', read1, { kind: 'not-installed', at: t2 }, { state: 'not-installed', since: t2 }],
    ['the access taken away', read1, { kind: 'forbidden', at: t2 }, { state: 'forbidden', since: t2 }],
    // As for not installed and forbidden, a state that lasts keeps the time it began.
    ['still a Kubescape that serves no profiles keeps since', { state: 'not-served', since: t1 }, { kind: 'not-served', at: t2 }, { state: 'not-served', since: t1 }],
  ])('reduce %#: %s', (_n, prev, poll, expected) => expect(summary(reduceConnections(prev, poll))).toStrictEqual(expected));
});

describe('connectionsChanged', () => {
  it.each<[string, ConnectionsSnapshot, ConnectionsSnapshot, 'state' | 'data' | null]>([
    // The list's size and how long it took change on every poll; the pages show neither.
    ['a later poll with the same profiles, its list larger and slower', read1, reduceConnections(read1, { kind: 'read', at: t2, data: connectionsData(BOTH, { bytes: 5120, ms: 45 }) }), null],
    ['one profile fewer', read1, reduceConnections(read1, { kind: 'read', at: t2, data: connectionsData([readProfile(clientOutsideHttp)], { bytes: 4096, ms: 30 }) }), 'data'],
    ['read, then not answering', read1, unavailable2, 'state'],
    ['not answering, for another reason', unavailable2, { ...unavailable2, reason: ANSWERED_500 }, 'data'],
  ])('changed %#: %s', (_n, a, b, expected) => expect(connectionsChanged(a, b)).toBe(expected));
});
