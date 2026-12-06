import type { Alert } from './alerts';
import type { RuleBinding, RuntimeRule } from './runtime-rules';

/** The most alerts netatlas keeps of one cluster, newest first: a busy cluster shows its newest. */
export const ALERTS_KEPT = 2000;

/** Whether the log of one node agent pod could be read: read, refused by the role, or failed with the reason. */
export type AgentState = { readonly state: 'read' } | { readonly state: 'refused' } | { readonly state: 'failed'; readonly reason: string };

/** Alert lines lacking one field: how many, and the kubelet time of the newest, as an ISO time. */
export interface Unread {
  readonly field: string;
  readonly count: number;
  readonly newest: string;
}

/** Why netatlas may have missed a part of a node agent's log. */
export type GapCause = 'skip' | 'restarts' | 'restart-during-read' | 'pod-get-failed' | 'previous-failed' | 'previous-cut' | 'clock-back';

/**
 * A part of a log netatlas may have missed, dated where alerts may be missing. A failed read of the log before a
 * restart, and a failed question of which container runs now, always carry their reason, which their note says; no
 * other cause has one.
 */
export type Gap =
  | { readonly cause: Exclude<GapCause, 'previous-failed' | 'pod-get-failed'>; readonly at: string }
  | { readonly cause: 'previous-failed' | 'pod-get-failed'; readonly at: string; readonly reason: string };

/** Alert lines left out for being dated ahead of netatlas's clock: how many, and the time of the last poll that left one out. */
export interface Ahead {
  readonly count: number;
  readonly newest: string;
}

/**
 * What may make a node's counts short, kept by node rather than by pod: a node agent pod replaced on its node, or gone
 * from it, must not take with it what its reads could not show.
 */
export interface NodeMisses {
  /** Alert lines netatlas could not read since it first read a node agent on this node, by the field each lacks, in the order first seen. */
  readonly unread: readonly Unread[];
  /**
   * How many times a read on this node went on at the next second, since netatlas first read a node agent on it: one
   * second of the log filled a whole read, so the rest of that second may not have been read.
   */
  readonly skipped: number;
  /** The parts of the log it may have missed, one per cause, each at its newest time. */
  readonly gaps: readonly Gap[];
  readonly ahead: Ahead | null;
}

/** A node that had nothing missed. */
export const NO_MISSES: NodeMisses = { unread: [], skipped: 0, gaps: [], ahead: null };

/** What the newest poll did with one node agent pod; the first pod listed on a node carries that node's misses. */
export interface AgentRead extends NodeMisses {
  readonly pod: string;
  readonly node: string;
  readonly read: AgentState;
  /** Whether the last read reached the limit with lines after it that are read at the next polls. */
  readonly waiting: boolean;
}

/** A node no node agent pod is listed on any more, kept while what it may have missed is within the 24 hours. */
export interface GoneNode extends NodeMisses {
  readonly node: string;
}

/** The 24 hours the page counts, in milliseconds. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** Every time a node's misses hold, as milliseconds. */
const missTimes = (m: NodeMisses): number[] =>
  [...m.unread.map((u) => u.newest), ...m.gaps.map((g) => g.at), ...(m.ahead === null ? [] : [m.ahead.newest])].map((time) => Date.parse(time));

/**
 * Whether a time, in milliseconds, is within the 24 hours before `at`. The start of the 24 hours counts, as it does for
 * the alerts dropped at the limit.
 */
const withinDayOf =
  (at: string) =>
  (time: number): boolean =>
    time >= Date.parse(at) - DAY_MS;

/**
 * Whether these misses may hide alerts of the 24 hours before `at`. Each entry keeps its newest time, so one that left
 * the 24 hours says nothing more.
 */
export function missesWithinDay(m: NodeMisses, at: string): boolean {
  return missTimes(m).some(withinDayOf(at));
}

/**
 * The parts of these misses whose own time is within the 24 hours before `at`: a part older than that hides no alert of
 * the 24 hours, so a node does not carry its note for weeks. The skips go with their missed part, which is dated at the
 * newest skipped second.
 */
export function keptWithinDay(m: NodeMisses, at: string): NodeMisses {
  const within = (time: string): boolean => withinDayOf(at)(Date.parse(time));
  const gaps = m.gaps.filter((g) => within(g.at));
  return {
    unread: m.unread.filter((u) => within(u.newest)),
    skipped: gaps.some((g) => g.cause === 'skip') ? m.skipped : 0,
    gaps,
    ahead: m.ahead !== null && within(m.ahead.newest) ? m.ahead : null,
  };
}

/** Whether this agent may hide alerts of the 24 hours before `at`: a log not read, lines still to read, or its misses. */
export function moreWithinDay(agent: AgentRead, at: string): boolean {
  return agent.read.state !== 'read' || agent.waiting || missesWithinDay(agent, at);
}

// ISO times of one form sort as text.
const laterIso = (a: string, b: string): string => (a > b ? a : b);

/** `counts` with `entry` added: its count to the field's, the later newest time; a field first seen goes last. */
export function withUnread(counts: readonly Unread[], entry: Unread): readonly Unread[] {
  const one = counts.find((c) => c.field === entry.field);
  if (one === undefined) return [...counts, entry];
  return counts.map((c) => (c === one ? { field: c.field, count: c.count + entry.count, newest: laterIso(c.newest, entry.newest) } : c));
}

/** `gaps` with `gap`: one entry per cause, which keeps its later time and that time's reason, so a node's state stays small. */
export function withGap(gaps: readonly Gap[], gap: Gap): readonly Gap[] {
  const one = gaps.find((g) => g.cause === gap.cause);
  if (one === undefined) return [...gaps, gap];
  return Date.parse(gap.at) >= Date.parse(one.at) ? gaps.map((g) => (g === one ? gap : g)) : gaps;
}

/** A node's misses with what a read added: counts added, each entry at its later time, one gap per cause. */
export function mergeMisses(a: NodeMisses, b: NodeMisses): NodeMisses {
  const ahead = a.ahead === null ? b.ahead : b.ahead === null ? a.ahead : { count: a.ahead.count + b.ahead.count, newest: laterIso(a.ahead.newest, b.ahead.newest) };
  return {
    unread: b.unread.reduce(withUnread, a.unread),
    skipped: a.skipped + b.skipped,
    gaps: b.gaps.reduce(withGap, a.gaps),
    ahead,
  };
}

/**
 * The gone nodes still worth keeping at `at`, each with the parts whose time is within the 24 hours before it: those
 * that keep a part, and past `most`, those whose newest time is newest, in their order. Dropping the oldest never drops
 * the newest time, so whether some count may be short stays the same; only the notes of the oldest gone nodes go.
 */
export function keepGone(gone: readonly GoneNode[], at: string, most: number): readonly GoneNode[] {
  const within = gone.map((g): GoneNode => ({ node: g.node, ...keptWithinDay(g, at) })).filter((g) => missesWithinDay(g, at));
  if (within.length <= most) return within;
  const newest = (g: GoneNode): number => Math.max(...missTimes(g));
  // Ranked newest first; of two at one time the one listed first stays, since the sort is stable.
  const kept = new Set(within.toSorted((x, y) => newest(y) - newest(x)).slice(0, most));
  return within.filter((g) => kept.has(g));
}

/** Kubescape's rules and rule bindings as one poll listed them; `served` is whether the API server knows their kinds. */
export type RulesRead =
  | { readonly kind: 'read'; readonly served: boolean; readonly rules: readonly RuntimeRule[]; readonly bindings: readonly RuleBinding[] }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly reason: string };

/**
 * One poll of a cluster's node agents: what it read, or why it could not list them. `cut` says the poll dropped alerts
 * for the limit, and `gone` holds the nodes no pod is listed on that may still hide alerts; each is left out when there
 * is nothing to say.
 */
export type AlertsPoll =
  | {
      readonly kind: 'read';
      readonly at: string;
      readonly agents: readonly AgentRead[];
      readonly rules: RulesRead;
      readonly alerts: readonly Alert[];
      readonly cut?: true;
      readonly gone?: readonly GoneNode[];
    }
  | { readonly kind: 'agents-failed'; readonly at: string; readonly reason: string };

/** The newest poll that listed the node agents, without the alerts it read. */
export interface AlertsRead {
  readonly at: string;
  readonly agents: readonly AgentRead[];
  readonly rules: RulesRead;
  readonly gone?: readonly GoneNode[];
}

/** What netatlas keeps of a cluster's alerts, in memory only: a restarted netatlas reads the last 24 hours of each log again. */
export interface ClusterAlerts {
  /** The newest poll that listed the node agents. */
  readonly read: AlertsRead | null;
  /** Set while the newest poll could not list them. */
  readonly failed: { readonly at: string; readonly reason: string } | null;
  /** When a poll first listed them. */
  readonly since: string | null;
  /** Newest first, at most ALERTS_KEPT. */
  readonly alerts: readonly Alert[];
  /** Whether a poll ever dropped an alert for the limit: the list is then not all that was raised, and stays so. */
  readonly cut: boolean;
}

const NOTHING_KEPT: ClusterAlerts = { read: null, failed: null, since: null, alerts: [], cut: false };

// ISO times of one form sort as text. The sort is stable, so of two alerts at one time the newer, put first, stays first.
const newestFirst = (a: Alert, b: Alert): number => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);

/**
 * The newest ALERTS_KEPT of `older` and `newer`, newest first, and whether any was dropped. Every alert dropped is as
 * old as or older than each one kept, so the oldest kept is never newer than a dropped one.
 */
export function newestKept(older: readonly Alert[], newer: readonly Alert[]): { readonly alerts: readonly Alert[]; readonly dropped: boolean } {
  if (newer.length === 0) return { alerts: older, dropped: false };
  const merged = [...newer, ...older];
  return { alerts: merged.toSorted(newestFirst).slice(0, ALERTS_KEPT), dropped: merged.length > ALERTS_KEPT };
}

/** Moves what a cluster keeps by one poll. A poll that cannot list the node agents keeps what was read before. */
export function reduceAlerts(prev: ClusterAlerts | undefined, poll: AlertsPoll): ClusterAlerts {
  const kept = prev ?? NOTHING_KEPT;
  if (poll.kind === 'agents-failed') return { ...kept, failed: { at: poll.at, reason: poll.reason } };
  const { alerts, dropped } = newestKept(kept.alerts, poll.alerts);
  const gone = poll.gone !== undefined && poll.gone.length > 0 ? { gone: poll.gone } : {};
  return {
    read: { at: poll.at, agents: poll.agents, rules: poll.rules, ...gone },
    failed: null,
    since: kept.since ?? poll.at,
    alerts,
    // The poll kept only its newest alerts, so what it dropped is not in its list for the merge to see.
    cut: kept.cut || dropped || poll.cut === true,
  };
}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Whether the pages must be told: anything but the poll's time changed. */
export function alertsChanged(prev: ClusterAlerts | undefined, next: ClusterAlerts): boolean {
  if (prev === undefined) return true;
  const withoutTime = (read: AlertsRead | null) => (read === null ? null : { agents: read.agents, rules: read.rules, gone: read.gone ?? [] });
  // A poll that read nothing new keeps the same alert objects, so the common case is settled without writing 2,000 out.
  const sameAlerts = prev.alerts.length === next.alerts.length && prev.alerts.every((a, i) => same(a, next.alerts[i]));
  return !(sameAlerts && prev.cut === next.cut && prev.since === next.since && same(prev.failed, next.failed) && same(withoutTime(prev.read), withoutTime(next.read)));
}
