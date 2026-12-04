import { describe, expect, it } from 'vitest';
import { spanOf, type SpanKey } from './span';
import {
  reduceTraffic,
  spanAgeLine,
  spanDue,
  spanNoteText,
  spanView,
  trafficNote,
  trafficSourcesLabel,
  type RecentPairs,
  type SpanNote,
  type SpanState,
  type TrafficFigures,
  type TrafficNote,
  type TrafficPoll,
  type TrafficSnapshot,
} from './traffic-status';
import type { ClusterSnapshot } from './types';

const t1 = new Date('2026-11-28T10:00:00Z');
const t2 = new Date('2026-11-28T10:00:30Z');
const t3 = new Date('2026-11-28T10:01:00Z');
const t4 = new Date('2026-11-28T10:01:30Z');

const REFUSED = 'Prometheus refused the connection';
const STOPPED = 'Prometheus stopped answering';
const DOMAIN = 'cluster.local';

const figures = (at: Date, value: number): TrafficFigures => ({
  at,
  requests: [{ labels: { reporter: 'source', source_workload: 'frontend' }, value }],
  requestBytes: [],
  responseBytes: [],
  closed: [],
});
const F1 = figures(t1, 2.5);
const F4 = figures(t4, 4);
const R1: RecentPairs = { at: t1, pairs: [{ labels: { source_workload: 'frontend', destination_workload: 'cart' }, value: 120 }] };
const R3: RecentPairs = { at: t3, pairs: [] };

const REACHABLE_T1: TrafficSnapshot = { status: { state: 'reachable', since: t1, lastSeen: t1 }, clusterDomain: DOMAIN, figures: F1 };
const UNREACHABLE_T2: TrafficSnapshot = { status: { state: 'unreachable', since: t2, reason: REFUSED, lastSeen: t1 }, clusterDomain: DOMAIN, figures: F1 };

describe('reduceTraffic', () => {
  it.each<[string, TrafficSnapshot, TrafficPoll, TrafficSnapshot]>([
    ['connecting, then ok', { status: { state: 'connecting' }, clusterDomain: DOMAIN }, { type: 'ok', figures: F1 }, REACHABLE_T1],
    ['reachable, then failed', REACHABLE_T1, { type: 'failed', at: t2, reason: REFUSED }, UNREACHABLE_T2],
    [
      'unreachable, then failed again',
      UNREACHABLE_T2,
      { type: 'failed', at: t3, reason: STOPPED },
      { status: { state: 'unreachable', since: t2, reason: STOPPED, lastSeen: t1 }, clusterDomain: DOMAIN, figures: F1 },
    ],
    ['unreachable, then ok', UNREACHABLE_T2, { type: 'ok', figures: F4 }, { status: { state: 'reachable', since: t4, lastSeen: t4 }, clusterDomain: DOMAIN, figures: F4 }],
    // Each poll's figures replace the last ones, also while the source stays reachable.
    ['reachable, then ok again', REACHABLE_T1, { type: 'ok', figures: F4 }, { status: { state: 'reachable', since: t1, lastSeen: t4 }, clusterDomain: DOMAIN, figures: F4 }],
    ['recent while unreachable', { ...UNREACHABLE_T2, recent: R1 }, { type: 'recent', recent: R3 }, { ...UNREACHABLE_T2, recent: R3 }],
    ['recent while connecting', { status: { state: 'connecting' }, clusterDomain: DOMAIN }, { type: 'recent', recent: R1 }, { status: { state: 'connecting' }, clusterDomain: DOMAIN, recent: R1 }],
  ])('reduceTraffic %#: %s', (_name, before, poll, after) => {
    expect(reduceTraffic(before, poll)).toStrictEqual(after);
  });
});

/** The last hour as Prometheus answered it 8 hours before the poll's figures, which a page showing that hour shows. */
const EIGHT_HOURS_BEFORE = new Date('2026-11-28T02:00:00Z');
const HOUR_FROM_BEFORE = figures(EIGHT_HOURS_BEFORE, 7);

describe('trafficNote', () => {
  it.each<[string, TrafficSnapshot | undefined, SpanKey, TrafficNote]>([
    ['no traffic source', undefined, '5m', { kind: 'none', text: 'No traffic source for atlas-a: its registry entry names no Prometheus.' }],
    ['connecting', { status: { state: 'connecting' }, clusterDomain: DOMAIN }, '5m', { kind: 'reading' }],
    ['unreachable, with figures', UNREACHABLE_T2, '5m', { kind: 'unavailable', since: t2, reason: REFUSED, figuresAt: t1 }],
    ['unreachable, never answered', { status: { state: 'unreachable', since: t2, reason: REFUSED }, clusterDomain: DOMAIN }, '5m', { kind: 'unavailable', since: t2, reason: REFUSED }],
    ['reachable', REACHABLE_T1, '5m', { kind: 'live' }],
    // The note gives the age of the figures the page shows: those of the time chosen, never the poll's 5 minutes.
    [
      'unreachable, on a page that shows the last hour from an answer of 8 hours before',
      { ...UNREACHABLE_T2, spans: { '1h': { asked: EIGHT_HOURS_BEFORE, answer: { type: 'ok', figures: HOUR_FROM_BEFORE }, figures: HOUR_FROM_BEFORE } } },
      '1h',
      { kind: 'unavailable', since: t2, reason: REFUSED, figuresAt: EIGHT_HOURS_BEFORE },
    ],
    // The page shows no figure for the hour, so the note promises none.
    ['unreachable, on a page that shows the last hour with no answer for it', UNREACHABLE_T2, '1h', { kind: 'unavailable', since: t2, reason: REFUSED }],
    [
      'unreachable, on a page that shows the last 5 minutes while the last hour is kept',
      { ...UNREACHABLE_T2, spans: { '1h': { asked: EIGHT_HOURS_BEFORE, answer: { type: 'ok', figures: HOUR_FROM_BEFORE }, figures: HOUR_FROM_BEFORE } } },
      '5m',
      { kind: 'unavailable', since: t2, reason: REFUSED, figuresAt: t1 },
    ],
  ])('trafficNote %#: %s', (_name, traffic, span, expected) => {
    expect(trafficNote('atlas-a', traffic, span)).toStrictEqual(expected);
  });
});

const cluster = (name: string, traffic?: TrafficSnapshot): ClusterSnapshot => ({ name, status: { state: 'connecting' }, synced: false, ...(traffic && { traffic }) });

describe('trafficSourcesLabel', () => {
  it.each<[string, ClusterSnapshot[], string | null]>([
    ['no cluster names a Prometheus', [cluster('atlas-a'), cluster('atlas-b')], null],
    // atlas-c names no Prometheus, so it is not counted.
    ['two configured, one live', [cluster('atlas-a', REACHABLE_T1), cluster('atlas-b', UNREACHABLE_T2), cluster('atlas-c')], 'Prometheus, 1 of 2'],
  ])('trafficSourcesLabel %#: %s', (_name, clusters, expected) => {
    expect(trafficSourcesLabel(clusters)).toBe(expected);
  });
});

/** The figures Prometheus gave for the last hour: their own values, so they are never taken for the polled ones. */
const HOUR_FIGURES = figures(t2, 7);
const HOUR_OK: SpanState = { asked: t2, answer: { type: 'ok', figures: HOUR_FIGURES }, figures: HOUR_FIGURES };
const HOUR_FAILED_KEPT: SpanState = { asked: t2, answer: { type: 'failed', at: t3, reason: REFUSED }, figures: HOUR_FIGURES };
const HOUR_SHORT: SpanState = { asked: t2, answer: { type: 'short', at: t4 } };
const withHour = (t: TrafficSnapshot, state: SpanState): TrafficSnapshot => ({ ...t, spans: { '1h': state } });

// A chosen time's answers sit beside the polled figures and never move them: the polled 5 minutes stay what every page
// without a time shows. A failed answer keeps the last figures, which the page says are from before; a short one drops
// them, so a shorter time is never shown as the one chosen.
describe('reduceTraffic with a chosen time', () => {
  it.each<[string, TrafficSnapshot, TrafficPoll, TrafficSnapshot]>([
    ['the last hour asked', REACHABLE_T1, { type: 'span-asked', span: '1h', at: t2 }, { ...REACHABLE_T1, spans: { '1h': { asked: t2 } } }],
    [
      'its figures answered',
      { ...REACHABLE_T1, spans: { '1h': { asked: t2 } } },
      { type: 'span', span: '1h', answer: { type: 'ok', figures: HOUR_FIGURES } },
      { ...REACHABLE_T1, spans: { '1h': { asked: t2, answer: { type: 'ok', figures: HOUR_FIGURES }, figures: HOUR_FIGURES } } },
    ],
    [
      'a failed answer after them keeps them',
      withHour(REACHABLE_T1, HOUR_OK),
      { type: 'span', span: '1h', answer: { type: 'failed', at: t3, reason: REFUSED } },
      { ...REACHABLE_T1, spans: { '1h': { asked: t2, answer: { type: 'failed', at: t3, reason: REFUSED }, figures: HOUR_FIGURES } } },
    ],
    [
      'an answer that Prometheus holds too little drops them',
      withHour(REACHABLE_T1, HOUR_FAILED_KEPT),
      { type: 'span', span: '1h', answer: { type: 'short', at: t4 } },
      { ...REACHABLE_T1, spans: { '1h': { asked: t2, answer: { type: 'short', at: t4 } } } },
    ],
    [
      'a poll of the last 5 minutes keeps the chosen time as it was',
      withHour(REACHABLE_T1, HOUR_SHORT),
      { type: 'ok', figures: F4 },
      { status: { state: 'reachable', since: t1, lastSeen: t4 }, clusterDomain: DOMAIN, figures: F4, spans: { '1h': { asked: t2, answer: { type: 'short', at: t4 } } } },
    ],
    // A page keeps showing the figures it has while the new answer is on its way.
    [
      'the last hour asked again keeps its answer and figures',
      withHour(REACHABLE_T1, HOUR_OK),
      { type: 'span-asked', span: '1h', at: t4 },
      { ...REACHABLE_T1, spans: { '1h': { asked: t4, answer: { type: 'ok', figures: HOUR_FIGURES }, figures: HOUR_FIGURES } } },
    ],
  ])('reduceTraffic with a chosen time %#: %s', (_name, before, poll, after) => {
    expect(reduceTraffic(before, poll)).toStrictEqual(after);
  });
});

// A time is asked only while a page shows it, so a time opened again after hours would show its old figures as the time
// chosen. The answer is kept for twice the time's refresh (1 minute for the last hour, 30 minutes for the last 7 days),
// counted from when its question was asked; older, it is dropped when the time is asked again, and the page reads the
// time anew. A failed answer counts by its own time, so a page that stays open keeps showing the last figures with
// their age while Prometheus keeps failing.
describe('a chosen time asked again after its answer has aged', () => {
  const WEEK_FIGURES = figures(t1, 8);
  const WEEK_OK: SpanState = { asked: t1, answer: { type: 'ok', figures: WEEK_FIGURES }, figures: WEEK_FIGURES };
  const at = (iso: string) => new Date(iso);

  it.each<[string, TrafficSnapshot, TrafficPoll, TrafficSnapshot]>([
    [
      'the last hour asked again 2 minutes after its answer keeps it',
      withHour(REACHABLE_T1, HOUR_OK),
      { type: 'span-asked', span: '1h', at: at('2026-11-28T10:02:30Z') },
      { ...REACHABLE_T1, spans: { '1h': { asked: at('2026-11-28T10:02:30Z'), answer: { type: 'ok', figures: HOUR_FIGURES }, figures: HOUR_FIGURES } } },
    ],
    [
      'the last hour asked again 2 minutes and 1 second after its answer drops it',
      withHour(REACHABLE_T1, HOUR_OK),
      { type: 'span-asked', span: '1h', at: at('2026-11-28T10:02:31Z') },
      { ...REACHABLE_T1, spans: { '1h': { asked: at('2026-11-28T10:02:31Z') } } },
    ],
    [
      'a failed answer of 2 minutes before keeps the older figures it shows',
      withHour(REACHABLE_T1, { asked: t3, answer: { type: 'failed', at: t3, reason: REFUSED }, figures: HOUR_FIGURES }),
      { type: 'span-asked', span: '1h', at: at('2026-11-28T10:03:00Z') },
      { ...REACHABLE_T1, spans: { '1h': { asked: at('2026-11-28T10:03:00Z'), answer: { type: 'failed', at: t3, reason: REFUSED }, figures: HOUR_FIGURES } } },
    ],
    [
      'the last 7 days asked again an hour after its answer keeps it',
      { ...REACHABLE_T1, spans: { '7d': WEEK_OK } },
      { type: 'span-asked', span: '7d', at: at('2026-11-28T11:00:00Z') },
      { ...REACHABLE_T1, spans: { '7d': { ...WEEK_OK, asked: at('2026-11-28T11:00:00Z') } } },
    ],
    [
      'the last 7 days asked again an hour and 1 second after its answer drops it',
      { ...REACHABLE_T1, spans: { '7d': WEEK_OK } },
      { type: 'span-asked', span: '7d', at: at('2026-11-28T11:00:01Z') },
      { ...REACHABLE_T1, spans: { '7d': { asked: at('2026-11-28T11:00:01Z') } } },
    ],
  ])('a chosen time asked again %#: %s', (_name, before, poll, after) => {
    expect(reduceTraffic(before, poll)).toStrictEqual(after);
  });
});

// A slow Prometheus can answer a question after a later one: the answer of the earlier question is older news and
// never replaces the later one. Each answer carries the time its question was asked.
describe('an answer to an earlier question that comes after a later one', () => {
  const LATER = figures(t4, 9);
  const EARLIER = figures(t3, 5);

  it.each<[string, SpanState, TrafficPoll]>([
    ['a failure asked earlier, after figures asked later', { asked: t4, answer: { type: 'ok', figures: LATER }, figures: LATER }, { type: 'span', span: '1h', answer: { type: 'failed', at: t3, reason: REFUSED } }],
    ['figures asked earlier, after a failure asked later', { asked: t4, answer: { type: 'failed', at: t4, reason: STOPPED }, figures: HOUR_FIGURES }, { type: 'span', span: '1h', answer: { type: 'ok', figures: EARLIER } }],
    ['a short history asked earlier, after figures asked later', { asked: t4, answer: { type: 'ok', figures: LATER }, figures: LATER }, { type: 'span', span: '1h', answer: { type: 'short', at: t3 } }],
  ])('leaves the later answer as it was %#: %s', (_name, state, poll) => {
    expect(reduceTraffic(withHour(REACHABLE_T1, state), poll)).toStrictEqual(withHour(REACHABLE_T1, state));
  });
});

// A long time changes slowly and costs Prometheus most, so its answer is kept longer: a minute for the last hour, half an
// hour for the last 7 days. The last 5 minutes is the poll's, never asked on its own.
describe('spanDue', () => {
  const NOW = new Date('2026-11-28T11:00:00Z');
  const asked = (span: '15m' | '1h' | '6h' | '24h' | '7d', at: string): TrafficSnapshot => ({ ...REACHABLE_T1, spans: { [span]: { asked: new Date(at) } } });

  it.each<[string, TrafficSnapshot, SpanKey, boolean]>([
    ['the last 5 minutes, with no time asked', REACHABLE_T1, '5m', false],
    ['the last 5 minutes, while the last hour waits to be asked again', asked('1h', '2026-11-28T10:00:00Z'), '5m', false],
    ['the last hour, never asked', REACHABLE_T1, '1h', true],
    ['the last hour, asked 59 seconds before', asked('1h', '2026-11-28T10:59:01Z'), '1h', false],
    ['the last hour, asked 60 seconds before', asked('1h', '2026-11-28T10:59:00Z'), '1h', true],
    ['the last 7 days, asked 1,799 seconds before', asked('7d', '2026-11-28T10:30:01Z'), '7d', false],
    ['the last 7 days, asked 1,800 seconds before', asked('7d', '2026-11-28T10:30:00Z'), '7d', true],
    ['the last 15 minutes, asked 29 seconds before', asked('15m', '2026-11-28T10:59:31Z'), '15m', false],
    ['the last 15 minutes, asked 30 seconds before', asked('15m', '2026-11-28T10:59:30Z'), '15m', true],
    ['the last 6 hours, asked 299 seconds before', asked('6h', '2026-11-28T10:55:01Z'), '6h', false],
    ['the last 6 hours, asked 300 seconds before', asked('6h', '2026-11-28T10:55:00Z'), '6h', true],
    ['the last 24 hours, asked 599 seconds before', asked('24h', '2026-11-28T10:50:01Z'), '24h', false],
    ['the last 24 hours, asked 600 seconds before', asked('24h', '2026-11-28T10:50:00Z'), '24h', true],
  ])('tells whether a time is due to be asked %#: %s', (_name, traffic, span, expected) => {
    expect(spanDue(traffic, span, NOW)).toBe(expected);
  });
});

// The page reads the figures of the time chosen and the note above the map; the source's status and the 24-hour pairs
// are the poll's whatever the time, since the Traffic map is laid out with them.
describe('spanView', () => {
  const POLLED: TrafficSnapshot = { ...REACHABLE_T1, recent: R1 };
  const STATUS = { state: 'reachable', since: t1, lastSeen: t1 };

  it('shows the polled snapshot itself for the last 5 minutes, with no note', () => {
    const t = withHour(POLLED, HOUR_OK);
    const view = spanView(t, '5m');
    expect(view.traffic).toBe(t);
    expect(view).toStrictEqual({ traffic: t });
  });

  // A shared link to a time Prometheus cannot answer for draws no measured line: no figures, and a note that says why.
  it.each<[string, TrafficSnapshot, { figures?: TrafficFigures; status: unknown; recent?: RecentPairs; note?: SpanNote }]>([
    ['not asked yet', POLLED, { figures: undefined, status: STATUS, recent: R1, note: { kind: 'reading' } }],
    ['asked, with no answer yet', withHour(POLLED, { asked: t2 }), { figures: undefined, status: STATUS, recent: R1, note: { kind: 'reading' } }],
    [
      'asked again after an answer',
      withHour(POLLED, { asked: t4, answer: { type: 'ok', figures: HOUR_FIGURES }, figures: HOUR_FIGURES }),
      { figures: HOUR_FIGURES, status: STATUS, recent: R1, note: undefined },
    ],
    ['answered', withHour(POLLED, HOUR_OK), { figures: HOUR_FIGURES, status: STATUS, recent: R1, note: undefined }],
    ['too short a history', withHour(POLLED, HOUR_SHORT), { figures: undefined, status: STATUS, recent: R1, note: { kind: 'short' } }],
    ['failed, with figures from before', withHour(POLLED, HOUR_FAILED_KEPT), { figures: HOUR_FIGURES, status: STATUS, recent: R1, note: { kind: 'failed', reason: REFUSED, kept: true } }],
    [
      'failed, with none from before',
      withHour(POLLED, { asked: t2, answer: { type: 'failed', at: t3, reason: REFUSED } }),
      { figures: undefined, status: STATUS, recent: R1, note: { kind: 'failed', reason: REFUSED, kept: false } },
    ],
    // Prometheus answered with figures and a warning, as a querier over several stores does when one of them is slow or
    // down: the figures are shown, with a note that they may be incomplete.
    [
      'answered with a warning',
      withHour(POLLED, { asked: t2, answer: { type: 'ok', figures: HOUR_FIGURES, warned: true }, figures: HOUR_FIGURES }),
      { figures: HOUR_FIGURES, status: STATUS, recent: R1, note: { kind: 'warned' } },
    ],
  ])('shows the last hour %#: %s', (_name, traffic, expected) => {
    const view = spanView(traffic, '1h');
    expect({ figures: view.traffic.figures, status: view.traffic.status, recent: view.traffic.recent, note: view.note }).toStrictEqual(expected);
  });
});

// A failed or short answer is asked again only after the time's refresh, so those notes say when.
describe('spanNoteText', () => {
  it.each<[string, SpanNote, SpanKey, string]>([
    ['reading', { kind: 'reading' }, '1h', 'Reading the last hour from Prometheus.'],
    [
      'too short a history',
      { kind: 'short' },
      '7d',
      'Prometheus holds no figures from the start of the last 7 days, so netatlas shows none for that time. Choose a shorter time. netatlas asks again within 30 minutes.',
    ],
    [
      'failed, with no figures from before',
      { kind: 'failed', reason: 'Prometheus did not answer in time', kept: false },
      '24h',
      'netatlas could not read the last 24 hours from Prometheus: Prometheus did not answer in time. netatlas asks again within 10 minutes.',
    ],
    [
      'failed, with figures from before',
      { kind: 'failed', reason: 'Prometheus did not answer in time', kept: true },
      '24h',
      'netatlas could not read the last 24 hours from Prometheus: Prometheus did not answer in time. The figures shown are from its answer before. netatlas asks again within 10 minutes.',
    ],
    ['answered with a warning', { kind: 'warned' }, '7d', 'Prometheus answered the last 7 days with a warning, so these figures may be incomplete.'],
  ])('says what is shown for a chosen time %#: %s', (_name, note, span, expected) => {
    expect(spanNoteText(note, spanOf(span))).toBe(expected);
  });

  // The refresh of each time, as How often in the docs gives it.
  it.each<[SpanKey, string]>([
    ['15m', 'netatlas could not read the last 15 minutes from Prometheus: Prometheus refused the connection. netatlas asks again within 30 seconds.'],
    ['1h', 'netatlas could not read the last hour from Prometheus: Prometheus refused the connection. netatlas asks again within 1 minute.'],
    ['6h', 'netatlas could not read the last 6 hours from Prometheus: Prometheus refused the connection. netatlas asks again within 5 minutes.'],
    ['24h', 'netatlas could not read the last 24 hours from Prometheus: Prometheus refused the connection. netatlas asks again within 10 minutes.'],
    ['7d', 'netatlas could not read the last 7 days from Prometheus: Prometheus refused the connection. netatlas asks again within 30 minutes.'],
  ])('says when netatlas asks again for %s', (span, expected) => {
    expect(spanNoteText({ kind: 'failed', reason: REFUSED, kept: false }, spanOf(span))).toBe(expected);
  });
});

// A page that shows a chosen time says how old its figures are, in the words the unavailable note uses for an age; the
// last 5 minutes are the poll's, whose age the traffic note gives.
describe('spanAgeLine', () => {
  const POLLED: TrafficSnapshot = { ...REACHABLE_T1, recent: R1 };
  const TWELVE_MINUTES_LATER = new Date('2026-11-28T10:12:30Z');
  const lineFor = (t: TrafficSnapshot, span: SpanKey) => spanAgeLine(spanView(t, span).traffic, spanOf(span), TWELVE_MINUTES_LATER);

  it.each<[string, TrafficSnapshot, SpanKey, string | undefined]>([
    ['the last hour, answered', withHour(POLLED, HOUR_OK), '1h', 'Figures for the last hour read 12 minutes ago.'],
    ['the last hour, answered with a warning', withHour(POLLED, { ...HOUR_OK, answer: { type: 'ok', figures: HOUR_FIGURES, warned: true } }), '1h', 'Figures for the last hour read 12 minutes ago.'],
    // The figures shown after a failure are the ones of the answer before, and the line says how old they are.
    ['the last hour, failed, with figures from before', withHour(POLLED, HOUR_FAILED_KEPT), '1h', 'Figures for the last hour read 12 minutes ago.'],
    ['the last hour, not answered yet', withHour(POLLED, { asked: t2 }), '1h', undefined],
    ['the last hour, too short a history', withHour(POLLED, HOUR_SHORT), '1h', undefined],
    ['the last 5 minutes', withHour(POLLED, HOUR_OK), '5m', undefined],
  ])('the age of the figures shown %#: %s', (_name, traffic, span, expected) => {
    expect(lineFor(traffic, span)).toBe(expected);
  });
});
