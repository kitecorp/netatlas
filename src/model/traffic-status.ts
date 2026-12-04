import { count, formatAge } from './format';
import type { PromSample } from './prometheus-answer';
import type { Span, SpanKey } from './span';
import { reduceStatus, type SourceStatus } from './status';
import type { ClusterSnapshot } from './types';

/** The answers of one poll's four figure queries, and when the poll asked them. */
export interface TrafficFigures {
  readonly at: Date;
  readonly requests: readonly PromSample[];
  readonly requestBytes: readonly PromSample[];
  readonly responseBytes: readonly PromSample[];
  readonly closed: readonly PromSample[];
}

/** The pairs of workloads that called each other in the last 24 hours. */
export interface RecentPairs {
  readonly at: Date;
  readonly pairs: readonly PromSample[];
}

/** A time other than the polled 5 minutes, which is asked of Prometheus only when a page shows it. */
export type ChosenSpan = Exclude<SpanKey, '5m'>;

/**
 * Prometheus's answer for a chosen time: its figures, `short` when it holds no figures from the time's start, or the
 * reason it could not be read. `warned` when any of its queries came back with a warning: Prometheus still sends data
 * then, and a warning does not always mean a part is missing, so netatlas knows only that there was one. The warning's
 * own text is not kept, since it can name hosts of the Prometheus setup. The time of each answer is when its question
 * was asked.
 */
export type SpanAnswer =
  | { readonly type: 'ok'; readonly figures: TrafficFigures; readonly warned?: true }
  | { readonly type: 'short'; readonly at: Date }
  | { readonly type: 'failed'; readonly at: Date; readonly reason: string };

/** A chosen time: when it was last asked, its last answer, and the figures of its last ok answer, which a failure keeps. */
export interface SpanState {
  readonly asked: Date;
  readonly answer?: SpanAnswer;
  readonly figures?: TrafficFigures;
}

export type TrafficPoll =
  | { readonly type: 'ok'; readonly figures: TrafficFigures }
  | { readonly type: 'failed'; readonly at: Date; readonly reason: string }
  | { readonly type: 'recent'; readonly recent: RecentPairs }
  | { readonly type: 'span-asked'; readonly span: ChosenSpan; readonly at: Date }
  | { readonly type: 'span'; readonly span: ChosenSpan; readonly answer: SpanAnswer };

/** A cluster's traffic source: whether its Prometheus answers, and the last figures and pairs it gave. */
export interface TrafficSnapshot {
  readonly status: SourceStatus;
  readonly clusterDomain: string;
  readonly figures?: TrafficFigures;
  readonly recent?: RecentPairs;
  /** The chosen times a page asked for, beside the polled figures, which they never move. */
  readonly spans?: Readonly<Partial<Record<ChosenSpan, SpanState>>>;
}

export type TrafficNote =
  | { readonly kind: 'none'; readonly text: string }
  | { readonly kind: 'reading' }
  | { readonly kind: 'unavailable'; readonly since: Date; readonly reason: string; readonly figuresAt?: Date }
  | { readonly kind: 'live' };

/** When the question of an answer was asked. */
const answeredAt = (a: SpanAnswer): Date => (a.type === 'ok' ? a.figures.at : a.at);

/**
 * A chosen time's state after its answer. A failure keeps the last figures, which the page says are from before; a
 * short answer drops them, so a shorter time is never shown as the one chosen.
 */
function answered(before: SpanState | undefined, answer: SpanAnswer): SpanState {
  const figures = answer.type === 'ok' ? answer.figures : answer.type === 'failed' ? before?.figures : undefined;
  return { asked: before?.asked ?? answeredAt(answer), answer, ...(figures && { figures }) };
}

/**
 * A time is asked only while a page shows it, so a time opened again after hours would show old figures as the time
 * chosen. Its answer is kept while it is at most twice the time's refresh old, counted from when its question was asked;
 * older, it is dropped when the time is asked again, and the page reads the time anew.
 */
function askedAgain(before: SpanState | undefined, span: ChosenSpan, at: Date): SpanState {
  const kept = before?.answer;
  if (!kept || at.getTime() - answeredAt(kept).getTime() > 2 * SPAN_REFRESH_MS[span]) return { asked: at };
  return { ...before, asked: at };
}

/** A slow Prometheus can answer a question after a later one; the earlier question's answer is older news. */
const olderThanKept = (before: SpanState | undefined, answer: SpanAnswer): boolean =>
  before?.answer !== undefined && answeredAt(answer).getTime() < answeredAt(before.answer).getTime();

/**
 * Moves a cluster's traffic by one poll. Each ok poll's figures replace the last ones; a failed poll
 * keeps them, so the page goes on showing them with their age. The 24-hour pairs move on their own, and so does each
 * chosen time. A time asked again keeps an answer that is not too old, so a page goes on showing its figures while the
 * new one is on its way.
 */
export function reduceTraffic(t: TrafficSnapshot, p: TrafficPoll): TrafficSnapshot {
  switch (p.type) {
    case 'ok':
      return { ...t, status: reduceStatus(t.status, { type: 'ok', at: p.figures.at }), figures: p.figures };
    case 'failed':
      return { ...t, status: reduceStatus(t.status, { type: 'failed', at: p.at, reason: p.reason }) };
    case 'recent':
      return { ...t, recent: p.recent };
    case 'span-asked':
      return { ...t, spans: { ...t.spans, [p.span]: askedAgain(t.spans?.[p.span], p.span, p.at) } };
    case 'span':
      if (olderThanKept(t.spans?.[p.span], p.answer)) return t;
      return { ...t, spans: { ...t.spans, [p.span]: answered(t.spans?.[p.span], p.answer) } };
  }
}

/** How long a chosen time's answer is kept before a page asks again: a long time changes slowly and costs Prometheus most. */
export const SPAN_REFRESH_MS: Readonly<Record<ChosenSpan, number>> = { '15m': 30_000, '1h': 60_000, '6h': 300_000, '24h': 600_000, '7d': 1_800_000 };

/** Whether a page showing `span` should ask Prometheus for it now. The last 5 minutes is the poll's, never asked on its own. */
export function spanDue(t: TrafficSnapshot, span: SpanKey, now: Date): boolean {
  if (span === '5m') return false;
  const state = t.spans?.[span];
  return !state || now.getTime() - state.asked.getTime() >= SPAN_REFRESH_MS[span];
}

/**
 * What a page says above the figures of a chosen time when it has none of its own to show, only older ones, or ones
 * that came with a warning.
 */
export type SpanNote =
  | { readonly kind: 'reading' }
  | { readonly kind: 'short' }
  | { readonly kind: 'failed'; readonly reason: string; readonly kept: boolean }
  | { readonly kind: 'warned' };

/**
 * The snapshot a page reads for `span`, and its note. A chosen time's figures stand in for the polled ones, and no
 * figures are shown until it has its own, so a page never shows 5 minutes as another time. The source's status and the
 * 24-hour pairs stay the poll's whatever the time, since the Traffic map is laid out with them.
 */
export function spanView(t: TrafficSnapshot, span: SpanKey): { readonly traffic: TrafficSnapshot; readonly note?: SpanNote } {
  if (span === '5m') return { traffic: t };
  const state = t.spans?.[span];
  const { figures: _polled, ...rest } = t;
  const traffic = { ...rest, ...(state?.figures && { figures: state.figures }) };
  const answer = state?.answer;
  if (!answer) return { traffic, note: { kind: 'reading' } };
  switch (answer.type) {
    case 'ok':
      return answer.warned ? { traffic, note: { kind: 'warned' } } : { traffic };
    case 'short':
      return { traffic, note: { kind: 'short' } };
    case 'failed':
      return { traffic, note: { kind: 'failed', reason: answer.reason, kept: state.figures !== undefined } };
  }
}

/** A time's refresh in words, read from SPAN_REFRESH_MS so the note never promises another wait than the one kept. */
const refreshWords = (span: ChosenSpan): string => {
  const ms = SPAN_REFRESH_MS[span];
  return ms % 60_000 === 0 ? count(ms / 60_000, 'minute', 'minutes') : count(ms / 1000, 'second', 'seconds');
};

/**
 * The sentence of a chosen time's note. A failed or short answer is asked again only after the time's refresh, so
 * those notes say when.
 */
export function spanNoteText(note: SpanNote, span: Span): string {
  // The last 5 minutes are the poll's and get no note of a chosen time, so they have no refresh of their own to name.
  const again = span.key === '5m' ? '' : ` netatlas asks again within ${refreshWords(span.key)}.`;
  switch (note.kind) {
    case 'reading':
      return `Reading ${span.phrase} from Prometheus.`;
    case 'short':
      return `Prometheus holds no figures from the start of ${span.phrase}, so netatlas shows none for that time. Choose a shorter time.${again}`;
    case 'failed':
      return `netatlas could not read ${span.phrase} from Prometheus: ${note.reason}.${note.kept ? ' The figures shown are from its answer before.' : ''}${again}`;
    case 'warned':
      return `Prometheus answered ${span.phrase} with a warning, so these figures may be incomplete.`;
  }
}

/**
 * How old the figures of a chosen time are, for a page that shows them: `traffic` is what spanView gives the page. The
 * last 5 minutes are the poll's, whose age the traffic note gives; a time with no figures shown has no age to give.
 */
export function spanAgeLine(traffic: TrafficSnapshot, span: Span, now: Date): string | undefined {
  if (span.key === '5m' || !traffic.figures) return undefined;
  return `Figures for ${span.phrase} read ${formatAge(now.getTime() - traffic.figures.at.getTime(), 'long')}.`;
}

/**
 * What a page says about a cluster's traffic source; the component turns `unavailable` into its sentence. Its age is
 * that of the figures the page shows for `span`: a chosen time's own, or none while it has none, never the poll's.
 */
export function trafficNote(cluster: string, t: TrafficSnapshot | undefined, span: SpanKey): TrafficNote {
  if (!t) return { kind: 'none', text: `No traffic source for ${cluster}: its registry entry names no Prometheus.` };
  switch (t.status.state) {
    case 'connecting':
      return { kind: 'reading' };
    case 'unreachable': {
      const shown = spanView(t, span).traffic.figures;
      return { kind: 'unavailable', since: t.status.since, reason: t.status.reason, ...(shown && { figuresAt: shown.at }) };
    }
    case 'reachable':
      return { kind: 'live' };
  }
}

/** The frame's line about traffic sources: how many of the clusters that name a Prometheus answer now. */
export function trafficSourcesLabel(clusters: readonly ClusterSnapshot[]): string | null {
  const configured = clusters.flatMap((c) => (c.traffic ? [c.traffic] : []));
  if (configured.length === 0) return null;
  return `Prometheus, ${configured.filter((t) => t.status.state === 'reachable').length} of ${configured.length}`;
}
