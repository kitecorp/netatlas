import { describe, expect, it } from 'vitest';
import { findingsChanged, kubescapeSourcesLabel, reduceFindings, type FindingsPoll, type FindingsSnapshot } from './findings-status';
import page1 from './fixtures/kubescape/vulnerabilitymanifestsummaries.fullspec-list-page1.raw.json';
import wcssRec from './fixtures/kubescape/workloadconfigurationscansummaries.shop-recommender.get.json';
import { findingsData } from './kubescape';
import type { ClusterSnapshot } from './types';

const t1 = new Date('2026-11-28T10:00:00Z');
const t2 = new Date('2026-11-28T10:01:00Z');
const t3 = new Date('2026-11-28T10:02:00Z');

const NOT_ANSWERING = "Kubescape's storage did not answer";
const ANSWERED_500 = 'Kubescape answered 500';

const READ: Extract<FindingsPoll, { kind: 'read' }> = { kind: 'read', at: t1, vulnerabilities: page1.items, configurations: [wcssRec] };
const read1: Extract<FindingsSnapshot, { state: 'read' }> = { state: 'read', at: t1, data: findingsData(page1.items, [wcssRec]) };
const unavailable2: Extract<FindingsSnapshot, { state: 'unavailable' }> = { state: 'unavailable', since: t2, reason: NOT_ANSWERING, last: { at: t1, data: read1.data } };

/**
 * A read as its time and list lengths, a source not answering as its reason and the time of the data it
 * keeps; any other state whole, so a row also sees that no data was kept.
 */
function summary(s: FindingsSnapshot): unknown {
  switch (s.state) {
    case 'read':
      return { state: s.state, at: s.at, vulnerabilities: s.data.vulnerabilities.length, configurations: s.data.configurations.length };
    case 'unavailable':
      return { state: s.state, since: s.since, reason: s.reason, lastAt: s.last ? s.last.at : null };
    default:
      return s;
  }
}

describe('reduceFindings', () => {
  it.each<[string, FindingsSnapshot, FindingsPoll, Record<string, unknown>]>([
    ['the first read', { state: 'connecting' }, READ, { state: 'read', at: t1, vulnerabilities: 10, configurations: 1 }],
    ['not answering keeps the last findings', read1, { kind: 'failed', at: t2, reason: NOT_ANSWERING }, { state: 'unavailable', since: t2, reason: NOT_ANSWERING, lastAt: t1 }],
    ['still not answering keeps since', unavailable2, { kind: 'failed', at: t3, reason: NOT_ANSWERING }, { state: 'unavailable', since: t2, reason: NOT_ANSWERING, lastAt: t1 }],
    ['not answering from the start has no findings to keep', { state: 'connecting' }, { kind: 'failed', at: t1, reason: NOT_ANSWERING }, { state: 'unavailable', since: t1, reason: NOT_ANSWERING, lastAt: null }],
    ['a second failure gives its own reason and keeps since', unavailable2, { kind: 'failed', at: t3, reason: ANSWERED_500 }, { state: 'unavailable', since: t2, reason: ANSWERED_500, lastAt: t1 }],
    ['a read after not answering replaces it', unavailable2, { ...READ, at: t3 }, { state: 'read', at: t3, vulnerabilities: 10, configurations: 1 }],
    ['removed: the findings go at once', read1, { kind: 'not-installed', at: t2 }, { state: 'not-installed', since: t2 }],
    ['the access taken away', read1, { kind: 'forbidden', at: t2 }, { state: 'forbidden', since: t2 }],
  ])('reduce %#: %s', (_n, prev, poll, expected) => expect(summary(reduceFindings(prev, poll))).toStrictEqual(expected));
});

describe('findingsChanged', () => {
  it.each<[string, FindingsSnapshot, FindingsSnapshot, 'state' | 'data' | null]>([
    ['a later poll with the same records', read1, reduceFindings(read1, { ...READ, at: t2 }), null],
    ['one record fewer', read1, reduceFindings(read1, { ...READ, at: t2, vulnerabilities: page1.items.slice(1) }), 'data'],
    ['read, then not answering', read1, unavailable2, 'state'],
    ['not answering, for another reason', unavailable2, { ...unavailable2, reason: ANSWERED_500 }, 'data'],
  ])('changed %#: %s', (_n, a, b, expected) => expect(findingsChanged(a, b)).toBe(expected));
});

/** One snapshot of the findings source in each state, so a row names only the states. */
const IN_STATE: Record<FindingsSnapshot['state'], FindingsSnapshot> = {
  connecting: { state: 'connecting' },
  'not-installed': { state: 'not-installed', since: t1 },
  forbidden: { state: 'forbidden', since: t1 },
  unavailable: unavailable2,
  read: read1,
};
const snapshotsIn = (states: readonly FindingsSnapshot['state'][]): ClusterSnapshot[] =>
  states.map((state, i): ClusterSnapshot => ({ name: `atlas-${i}`, status: { state: 'connecting' }, synced: false, findings: IN_STATE[state] }));

describe('kubescapeSourcesLabel', () => {
  it.each<[string, FindingsSnapshot['state'][], string]>([
    ['one cluster read', ['read', 'not-installed'], 'Kubescape, 1 of 2'],
    ['none yet', ['connecting', 'connecting'], 'Kubescape, 0 of 2'],
  ])('sources label %#: %s', (_n, states, expected) => expect(kubescapeSourcesLabel(snapshotsIn(states))).toBe(expected));
});
