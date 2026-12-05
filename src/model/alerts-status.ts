import type { Alert } from './alerts';
import type { RuleBinding, RuntimeRule } from './runtime-rules';

/** The most alerts netatlas keeps of one cluster, newest first: a busy cluster shows its newest. */
export const ALERTS_KEPT = 2000;

/** Whether the log of one node agent pod could be read: read, refused by the role, or failed with the reason. */
export type AgentState = { readonly state: 'read' } | { readonly state: 'refused' } | { readonly state: 'failed'; readonly reason: string };

/** What the newest poll did with one node agent pod. */
export interface AgentRead {
  readonly pod: string;
  readonly node: string;
  readonly read: AgentState;
  /** Alert lines netatlas could not read since it first read this pod, by the field each lacks, in the order first seen. */
  readonly unread: readonly { readonly field: string; readonly count: number }[];
  /**
   * How many times a read of this pod went on at the next second, since netatlas first read it: more than one read
   * holds was written within one second, so the rest of that second was not read.
   */
  readonly skipped: number;
  /**
   * The time of the first line netatlas read of this pod, while that first read may not have reached the start of its
   * log; null when it did. Alerts before it are not known.
   */
  readonly from: string | null;
}

/** Kubescape's rules and rule bindings as one poll listed them; `served` is whether the API server knows their kinds. */
export type RulesRead =
  | { readonly kind: 'read'; readonly served: boolean; readonly rules: readonly RuntimeRule[]; readonly bindings: readonly RuleBinding[] }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly reason: string };

/** One poll of a cluster's node agents: what it read, or why it could not list them. */
export type AlertsPoll =
  | { readonly kind: 'read'; readonly at: string; readonly agents: readonly AgentRead[]; readonly rules: RulesRead; readonly alerts: readonly Alert[] }
  | { readonly kind: 'agents-failed'; readonly at: string; readonly reason: string };

/** The newest poll that listed the node agents, without the alerts it read. */
export interface AlertsRead {
  readonly at: string;
  readonly agents: readonly AgentRead[];
  readonly rules: RulesRead;
}

/** What netatlas keeps of a cluster's alerts, in memory only: a restarted netatlas reads the last lines of each log again. */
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

// ISO times of one form sort as text. The sort is stable, so of two alerts at one time the newer poll's, put first, stays first.
const newestFirst = (a: Alert, b: Alert): number => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);

/** Moves what a cluster keeps by one poll. A poll that cannot list the node agents keeps what was read before. */
export function reduceAlerts(prev: ClusterAlerts | undefined, poll: AlertsPoll): ClusterAlerts {
  const kept = prev ?? NOTHING_KEPT;
  if (poll.kind === 'agents-failed') return { ...kept, failed: { at: poll.at, reason: poll.reason } };
  const merged = [...poll.alerts, ...kept.alerts];
  return {
    read: { at: poll.at, agents: poll.agents, rules: poll.rules },
    failed: null,
    since: kept.since ?? poll.at,
    alerts: merged.toSorted(newestFirst).slice(0, ALERTS_KEPT),
    cut: kept.cut || merged.length > ALERTS_KEPT,
  };
}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Whether the pages must be told: anything but the poll's time changed. */
export function alertsChanged(prev: ClusterAlerts | undefined, next: ClusterAlerts): boolean {
  if (prev === undefined) return true;
  const withoutTime = (read: AlertsRead | null) => (read === null ? null : { agents: read.agents, rules: read.rules });
  // A poll that read nothing new keeps the same alert objects, so the common case is settled without writing 2,000 out.
  const sameAlerts = prev.alerts.length === next.alerts.length && prev.alerts.every((a, i) => same(a, next.alerts[i]));
  return !(sameAlerts && prev.cut === next.cut && prev.since === next.since && same(prev.failed, next.failed) && same(withoutTime(prev.read), withoutTime(next.read)));
}
