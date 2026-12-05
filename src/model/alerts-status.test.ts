import { describe, expect, it } from 'vitest';
import type { Alert } from './alerts';
import { ALERTS_KEPT, alertsChanged, type AlertsPoll, type ClusterAlerts, reduceAlerts } from './alerts-status';
import { alertAt } from './fixtures/alerts';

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
});

// A poll runs every few seconds; telling the pages of a poll that found nothing new would redraw them for nothing.
describe('whether the pages are told of a poll', () => {
  it.each<[string, ClusterAlerts | undefined, ClusterAlerts, boolean]>([
    ['not when only the time of the read changed', AFTER_FIRST, { ...AFTER_FIRST, read: { at: '2026-12-05T10:01:00.000Z', agents: [], rules: { kind: 'forbidden' } } }, false],
    ['when an alert was added', AFTER_FIRST, { ...AFTER_FIRST, alerts: [alertAt('2026-12-05T10:00:30.000Z', 2), FIRST] }, true],
    ['when the node agents could not be listed', AFTER_FIRST, { ...AFTER_FIRST, failed: { at: '2026-12-05T10:01:00.000Z', reason: NOT_ANSWERING } }, true],
    ['at the first poll', undefined, AFTER_FIRST, true],
    ['when only whether the alerts were cut changed', AFTER_FIRST, { ...AFTER_FIRST, cut: true }, true],
  ])('%s', (_case, prev, next, expected) => {
    expect(alertsChanged(prev, next)).toBe(expected);
  });
});
