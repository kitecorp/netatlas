import { describe, expect, it } from 'vitest';
import type { Alert } from './alerts';
import {
  ALERTS_KEPT,
  type AgentRead,
  alertsChanged,
  type AlertsPoll,
  type ClusterAlerts,
  type Gap,
  type GapCause,
  type GoneNode,
  keepGone,
  mergeMisses,
  moreWithinDay,
  reduceAlerts,
} from './alerts-status';
import { alertAt, ATLAS_B_AGENT } from './fixtures/alerts';

const NOT_ANSWERING = 'the API server did not answer in 10 s';

const FIRST = alertAt('2026-12-05T09:59:00.000Z', 1);

const readPoll = (at: string, alerts: readonly Alert[]): AlertsPoll => ({ kind: 'read', at, agents: [], rules: { kind: 'forbidden' }, alerts });

/** The state after the first poll that listed the node agents, which read one alert. */
const AFTER_FIRST: ClusterAlerts = {
  read: { at: '2026-12-05T10:00:00.000Z', agents: [], rules: { kind: 'forbidden' } },
  failed: null,
  since: '2026-12-05T10:00:00.000Z',
  alerts: [FIRST],
  cut: false,
};

/** A node no node agent pod is listed on any more, with one alert line it could not read. */
const GONE: GoneNode = { node: 'node-7', unread: [{ field: 'msg', count: 1, newest: '2026-12-05T09:30:00.000Z' }], skipped: 0, gaps: [], ahead: null };

/** `count` alerts one second apart from `start`, oldest first, numbered from `first`. */
function secondsApart(start: string, count: number, first: number): Alert[] {
  return Array.from({ length: count }, (_, i) => alertAt(new Date(Date.parse(start) + i * 1000).toISOString(), first + i));
}

describe('what netatlas keeps of the polls of the node agents', () => {
  it('keeps the read, its time as the time it first listed them, and its alerts', () => {
    expect(reduceAlerts(undefined, readPoll('2026-12-05T10:00:00.000Z', [FIRST]))).toStrictEqual(AFTER_FIRST);
  });

  // The page keeps at most 2,000 alerts of a cluster, so a busy cluster shows its newest.
  it('keeps the newest 2,000 alerts, newest first', () => {
    const first = reduceAlerts(undefined, readPoll('2026-12-05T09:00:00.000Z', secondsApart('2026-12-05T08:00:00.000Z', 3000, 0)));
    const second = reduceAlerts(first, readPoll('2026-12-05T09:15:00.000Z', secondsApart('2026-12-05T08:50:00.000Z', 1500, 3000)));

    expect([first.alerts.length, first.alerts[0]?.at, first.alerts[1999]?.at]).toStrictEqual([2000, '2026-12-05T08:49:59.000Z', '2026-12-05T08:16:40.000Z']);
    expect([second.alerts.length, second.alerts[0]?.at, second.alerts[1999]?.at]).toStrictEqual([2000, '2026-12-05T09:14:59.000Z', '2026-12-05T08:41:40.000Z']);
  });

  it('puts the newer poll first of two alerts at one time', () => {
    const next = reduceAlerts(AFTER_FIRST, readPoll('2026-12-05T10:01:00.000Z', [alertAt('2026-12-05T09:59:00.000Z', 2)]));

    expect(next.alerts.map((a) => a.pod)).toStrictEqual(['p2', 'p1']);
  });

  // A poll that could not list the node agents says so and keeps what was read before.
  it('keeps the last read and its alerts when a poll cannot list the node agents', () => {
    const failed = reduceAlerts(AFTER_FIRST, { kind: 'agents-failed', at: '2026-12-05T10:01:00.000Z', reason: NOT_ANSWERING });

    expect(failed).toStrictEqual({ ...AFTER_FIRST, failed: { at: '2026-12-05T10:01:00.000Z', reason: NOT_ANSWERING } });
  });

  it('clears the failure at the next poll that lists them', () => {
    const failed = reduceAlerts(AFTER_FIRST, { kind: 'agents-failed', at: '2026-12-05T10:01:00.000Z', reason: NOT_ANSWERING });

    expect(reduceAlerts(failed, readPoll('2026-12-05T10:02:00.000Z', []))).toStrictEqual({
      read: { at: '2026-12-05T10:02:00.000Z', agents: [], rules: { kind: 'forbidden' } },
      failed: null,
      since: '2026-12-05T10:00:00.000Z',
      alerts: [FIRST],
      cut: false,
    });
  });

  it('keeps no read when the first poll cannot list them', () => {
    expect(reduceAlerts(undefined, { kind: 'agents-failed', at: '2026-12-05T10:01:00.000Z', reason: NOT_ANSWERING })).toStrictEqual({
      read: null,
      failed: { at: '2026-12-05T10:01:00.000Z', reason: NOT_ANSWERING },
      since: null,
      alerts: [],
      cut: false,
    });
  });

  it("keeps a poll's gone nodes with its read", () => {
    const poll: AlertsPoll = { kind: 'read', at: '2026-12-05T10:00:00.000Z', agents: [], rules: { kind: 'forbidden' }, alerts: [], gone: [GONE] };

    expect(reduceAlerts(undefined, poll).read).toStrictEqual({ at: '2026-12-05T10:00:00.000Z', agents: [], rules: { kind: 'forbidden' }, gone: [GONE] });
  });
});

// netatlas drops the oldest alerts past 2,000 without a trace, so the pages must be able to say a list is not whole.
describe('whether what netatlas keeps was cut at the limit', () => {
  /** ALERTS_KEPT alerts one second apart from 08:00, p0 the oldest, read by one poll that drops none. */
  const AT_THE_LIMIT = reduceAlerts(undefined, readPoll('2026-12-05T09:00:00.000Z', secondsApart('2026-12-05T08:00:00.000Z', ALERTS_KEPT, 0)));
  /** One alert newer than all of them, so the merge drops the oldest. */
  const CUT = reduceAlerts(AT_THE_LIMIT, readPoll('2026-12-05T09:01:00.000Z', [alertAt('2026-12-05T09:00:30.000Z', ALERTS_KEPT)]));

  it('is not cut after a poll that keeps every alert it read', () => {
    expect([AT_THE_LIMIT.alerts.length, AT_THE_LIMIT.cut]).toStrictEqual([2000, false]);
  });

  it('is not cut after a later poll that stays within the limit', () => {
    const next = reduceAlerts(AFTER_FIRST, readPoll('2026-12-05T10:01:00.000Z', [alertAt('2026-12-05T10:00:30.000Z', 2)]));

    expect([next.alerts.length, next.cut]).toStrictEqual([2, false]);
  });

  it('is cut after a poll whose merge drops the oldest alert for the limit', () => {
    expect([CUT.alerts.length, CUT.alerts[0]?.pod, CUT.alerts.at(-1)?.pod, CUT.alerts.some((a) => a.pod === 'p0'), CUT.cut]).toStrictEqual([2000, 'p2000', 'p1', false, true]);
  });

  // Once dropped, the oldest alerts stay gone: a poll that reads nothing new does not bring them back.
  it('stays cut after a later poll that adds nothing', () => {
    expect(reduceAlerts(CUT, readPoll('2026-12-05T09:02:00.000Z', [])).cut).toBe(true);
  });

  it('stays cut after a poll that cannot list the node agents', () => {
    expect(reduceAlerts(CUT, { kind: 'agents-failed', at: '2026-12-05T09:02:00.000Z', reason: NOT_ANSWERING }).cut).toBe(true);
  });

  // A poll keeps only the newest 2,000 of what its reads found, so the store cannot see what the poll dropped: the poll
  // says so, and one alert kept is enough.
  it("a poll that dropped alerts for the limit makes the cluster's alerts cut", () => {
    const next = reduceAlerts(undefined, { kind: 'read', at: '2026-12-05T10:00:00.000Z', agents: [], rules: { kind: 'forbidden' }, alerts: [FIRST], cut: true });

    expect([next.alerts, next.cut]).toStrictEqual([[FIRST], true]);
  });
});

// A poll runs every few seconds; telling the pages of a poll that found nothing new would redraw them for nothing.
describe('whether the pages are told of a poll', () => {
  it.each<[string, ClusterAlerts | undefined, ClusterAlerts, boolean]>([
    ['not when only the time of the read changed', AFTER_FIRST, { ...AFTER_FIRST, read: { at: '2026-12-05T10:01:00.000Z', agents: [], rules: { kind: 'forbidden' } } }, false],
    ['when an alert was added', AFTER_FIRST, { ...AFTER_FIRST, alerts: [alertAt('2026-12-05T10:00:30.000Z', 2), FIRST] }, true],
    ['when the node agents could not be listed', AFTER_FIRST, { ...AFTER_FIRST, failed: { at: '2026-12-05T10:01:00.000Z', reason: NOT_ANSWERING } }, true],
    ['at the first poll', undefined, AFTER_FIRST, true],
    ['when only whether the alerts were cut changed', AFTER_FIRST, { ...AFTER_FIRST, cut: true }, true],
    ['when only the gone nodes changed', AFTER_FIRST, { ...AFTER_FIRST, read: { at: '2026-12-05T10:00:00.000Z', agents: [], rules: { kind: 'forbidden' }, gone: [GONE] } }, true],
  ])('%s', (_case, prev, next, expected) => {
    expect(alertsChanged(prev, next)).toBe(expected);
  });
});

// An agent may hide alerts of the 24 hours before `at` when something it left unread, skipped, missed, refused or still
// has to read is dated within them. The start of the 24 hours counts, as the alerts dropped at the limit do.
describe('whether a node agent may hide alerts of the 24 hours before a time', () => {
  const AT = '2026-12-05T10:00:00.000Z';
  /** Exactly 24 hours before AT, and one millisecond before that. */
  const START = '2026-12-04T10:00:00.000Z';
  const JUST_BEFORE = '2026-12-04T09:59:59.999Z';

  it('is not when it was read and left nothing unread, missed, refused or waiting', () => {
    expect(moreWithinDay(ATLAS_B_AGENT, AT)).toBe(false);
  });

  it.each<[string, Partial<AgentRead>]>([
    ['is when the log was refused', { read: { state: 'refused' } }],
    ['is when the log could not be read', { read: { state: 'failed', reason: 'the API server answered 500' } }],
    ['is when lines are still waiting to be read', { waiting: true }],
  ])('%s', (_case, change) => {
    expect(moreWithinDay({ ...ATLAS_B_AGENT, ...change }, AT)).toBe(true);
  });

  it.each<[string, (time: string) => Partial<AgentRead>]>([
    ['an alert line it could not read', (newest) => ({ unread: [{ field: 'msg', count: 1, newest }] })],
    ['a line left out for being dated ahead', (newest) => ({ ahead: { count: 1, newest } })],
  ])('%s: is when its newest is at the start of the 24 hours, not one millisecond before', (_case, change) => {
    expect([moreWithinDay({ ...ATLAS_B_AGENT, ...change(START) }, AT), moreWithinDay({ ...ATLAS_B_AGENT, ...change(JUST_BEFORE) }, AT)]).toStrictEqual([true, false]);
  });

  it.each<GapCause>(['skip', 'restarts', 'restart-during-read', 'pod-get-failed', 'previous-failed', 'previous-cut', 'clock-back'])(
    'a missed part from %s: is when it is dated at the start of the 24 hours, not one millisecond before',
    (cause) => {
      // A failed read of the log before a restart, and a failed question of which container runs now, always say why.
      const part = (at: string): Gap =>
        cause === 'previous-failed' || cause === 'pod-get-failed' ? { cause, at, reason: 'the API server answered 400' } : { cause, at };
      const gap = (at: string) => ({ ...ATLAS_B_AGENT, gaps: [part(at)] });

      expect([moreWithinDay(gap(START), AT), moreWithinDay(gap(JUST_BEFORE), AT)]).toStrictEqual([true, false]);
    },
  );

  // One entry of an agent decides nothing about the others: a later one inside the 24 hours is enough.
  it('is when any one of several entries is within the 24 hours', () => {
    const agent: AgentRead = {
      ...ATLAS_B_AGENT,
      unread: [{ field: 'msg', count: 1, newest: JUST_BEFORE }],
      gaps: [
        { cause: 'restarts', at: JUST_BEFORE },
        { cause: 'clock-back', at: START },
      ],
    };

    expect(moreWithinDay(agent, AT)).toBe(true);
  });
});

// A node agent pod replaced on its node, or gone from it, must not take with it what makes the node's counts short.
describe("what netatlas keeps of a node's misses", () => {
  it("adds what a read added: counts add, each keeps its newest time, one entry per cause", () => {
    expect(
      mergeMisses(
        {
          unread: [{ field: 'msg', count: 1, newest: '2026-12-05T09:00:00.000Z' }],
          skipped: 1,
          gaps: [{ cause: 'skip', at: '2026-12-05T09:00:00.999Z' }],
          ahead: { count: 1, newest: '2026-12-05T09:00:00.000Z' },
        },
        {
          unread: [
            { field: 'msg', count: 2, newest: '2026-12-05T09:30:00.000Z' },
            { field: 'RuleID', count: 1, newest: '2026-12-05T08:00:00.000Z' },
          ],
          skipped: 1,
          gaps: [
            { cause: 'skip', at: '2026-12-05T08:00:00.999Z' },
            { cause: 'clock-back', at: '2026-12-05T09:10:00.000Z' },
          ],
          ahead: { count: 2, newest: '2026-12-05T09:20:00.000Z' },
        },
      ),
    ).toStrictEqual({
      unread: [
        { field: 'msg', count: 3, newest: '2026-12-05T09:30:00.000Z' },
        { field: 'RuleID', count: 1, newest: '2026-12-05T08:00:00.000Z' },
      ],
      skipped: 2,
      gaps: [
        { cause: 'skip', at: '2026-12-05T09:00:00.999Z' },
        { cause: 'clock-back', at: '2026-12-05T09:10:00.000Z' },
      ],
      ahead: { count: 3, newest: '2026-12-05T09:20:00.000Z' },
    });
  });

  /** A gone node whose only miss is a clock that went back, at `at`. */
  const goneAt = (node: string, at: string): GoneNode => ({ node, unread: [], skipped: 0, gaps: [{ cause: 'clock-back', at }], ahead: null });

  // A gone node can hide alerts only while its newest time is within the 24 hours; the start of them counts, as it does
  // for a node agent that is still listed.
  it.each<[string, string, readonly GoneNode[]]>([
    ['at the start of the 24 hours is kept', '2026-12-04T10:00:00.000Z', [goneAt('node-7', '2026-12-04T10:00:00.000Z')]],
    ['a millisecond older is dropped', '2026-12-04T09:59:59.999Z', []],
  ])('a gone node whose newest time is %s', (_case, at, expected) => {
    expect(keepGone([goneAt('node-7', at)], '2026-12-05T10:00:00.000Z', 5000)).toStrictEqual(expected);
  });

  // Dropping the oldest never drops the newest time, so whether some count may be short stays the same.
  it('past the most kept, drops the gone nodes whose newest time is oldest and keeps the others in their order', () => {
    const nodes = [goneAt('node-a', '2026-12-05T09:00:00.000Z'), goneAt('node-b', '2026-12-05T08:00:00.000Z'), goneAt('node-c', '2026-12-05T09:30:00.000Z')];

    expect(keepGone(nodes, '2026-12-05T10:00:00.000Z', 2)).toStrictEqual([goneAt('node-a', '2026-12-05T09:00:00.000Z'), goneAt('node-c', '2026-12-05T09:30:00.000Z')]);
  });
});
