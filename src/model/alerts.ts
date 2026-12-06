import { field, isRecord, text } from './is-record';

/** The most characters of one text of an alert that netatlas keeps: a process's arguments can be as long as it likes. */
export const ALERT_TEXT_MOST = 300;

// The characters of Unicode's bidirectional algorithm that turn the direction of what follows: the Arabic letter mark,
// the left-to-right and right-to-left marks, the embeddings, overrides and their end, and the isolates and their end.
// Inside a cell they could make a command read as another than the one that ran, so each is shown as U+FFFD.
const DIRECTION_CONTROLS = /[؜‎‏‪-‮⁦-⁩]/g;

/** A copy of the text, built character by character, so it shares no memory with the string it was taken from. */
const copied = (value: string): string => Array.from(value).join('');

/**
 * A text as netatlas keeps it: each direction-control character shown as U+FFFD, then cut to `most` characters
 * (ALERT_TEXT_MOST for an alert's), the first `most - 1` and `…` when longer, never inside a character of two UTF-16
 * units. The result is a copy: a slice of a long string keeps the whole string alive in V8, so a kept alert of 300
 * characters would hold the megabytes of the field it was cut from, 2,000 times per cluster.
 */
export function cutText(value: string, most: number = ALERT_TEXT_MOST): string {
  const shown = value.replace(DIRECTION_CONTROLS, '�');
  if (shown.length <= most) return copied(shown);
  const head = shown.slice(0, most - 1);
  // A last unit that is the first half of a pair would end the text in half a character.
  const whole = /[\uD800-\uDBFF]$/.test(head) ? head.slice(0, -1) : head;
  return `${copied(whole)}…`;
}

/** The workload an alert names, which the cluster may no longer hold. */
export interface AlertWorkload {
  readonly namespace: string;
  readonly kind: string;
  readonly name: string;
}

/** One alert as the page shows it. `node` is the node of the node agent whose log held it, which the line does not name. */
export interface Alert {
  readonly ruleId: string;
  readonly ruleName: string;
  readonly severity: number;
  /** BaseRuntimeMetadata.timestamp as an ISO time, to the millisecond. */
  readonly at: string;
  readonly namespace: string;
  readonly pod: string;
  readonly container: string;
  readonly workload: AlertWorkload | null;
  readonly message: string;
  /** The process's path, then its arguments after the command line's first word; null when the line names neither. */
  readonly process: string | null;
  readonly node: string;
}

/**
 * How far ahead of netatlas's clock an alert may be dated. Polls are a minute apart and a node's clock is kept by its
 * time service, so a node a little ahead keeps its alerts, while a line dated far ahead cannot hold one of the places
 * kept for the newest alerts.
 */
export const AHEAD_MS = 5 * 60_000;

/** Whether an alert dated `at` is too far ahead of `now` to be kept. */
export const datedAhead = (at: string, now: number): boolean => Date.parse(at) > now + AHEAD_MS;

/** An alert as one line gives it, before netatlas knows which node agent's log held the line. */
export type AlertFields = Omit<Alert, 'node'>;

/** What one line of the node agent's log is: an alert, a line that is not one, or an alert that lacks a field. */
export type LineRead =
  | { readonly kind: 'alert'; readonly alert: AlertFields }
  | { readonly kind: 'skipped' }
  | { readonly kind: 'unread'; readonly field: string };

/** The process an alert names: its path, then the command line after its first word, which repeats the program. */
export function processText(tree: unknown): string | null {
  const path = text(field(tree, 'path'));
  const cmdline = text(field(tree, 'cmdline'));
  if (path === undefined) return cmdline === undefined ? null : cutText(cmdline);
  if (cmdline === undefined) return cutText(path);
  const space = cmdline.indexOf(' ');
  return cutText(space < 0 ? path : `${path} ${cmdline.slice(space + 1)}`);
}

/** Thrown inside the reader only, to stop at the first field an alert line lacks; it never leaves `readAlertLine`. */
class Unread {
  constructor(readonly field: string) {}
}

function parsed(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

/**
 * Reads one line of the node agent's log. The agent writes its own lines beside its alerts, in JSON and in text, so a
 * line is an alert only when it is an object holding both `RuleID` and `RuntimeK8sDetails`; every other line is
 * skipped. An alert line whose field is missing or of another type is unread with that field's path, so a change of the
 * agent's format is counted on the page rather than hidden. Nothing here logs or throws: an alert's text comes from a
 * program's arguments and may hold anything.
 */
export function readAlertLine(line: string): LineRead {
  const value = parsed(line);
  if (!isRecord(value) || !('RuleID' in value) || !('RuntimeK8sDetails' in value)) return { kind: 'skipped' };
  try {
    return { kind: 'alert', alert: alertFields(value) };
  } catch (e) {
    if (e instanceof Unread) return { kind: 'unread', field: e.field };
    throw e;
  }
}

/** The fields of an alert line, in the order the reader checks them; throws Unread at the first that does not fit. */
function alertFields(value: Record<string, unknown>): AlertFields {
  const nonEmpty = (v: unknown, path: string): string => {
    const s = text(v);
    if (s === undefined) throw new Unread(path);
    return s;
  };
  const string = (v: unknown, path: string): string => {
    if (typeof v !== 'string') throw new Unread(path);
    return v;
  };
  const record = (v: unknown, path: string): Record<string, unknown> => {
    if (!isRecord(v)) throw new Unread(path);
    return v;
  };

  const ruleId = nonEmpty(value.RuleID, 'RuleID');
  const k8s = record(value.RuntimeK8sDetails, 'RuntimeK8sDetails');
  const ruleName = string(value.msg, 'msg');
  const message = string(value.message, 'message');
  const meta = record(value.BaseRuntimeMetadata, 'BaseRuntimeMetadata');
  const severity = meta.severity;
  if (typeof severity !== 'number' || !Number.isInteger(severity)) throw new Unread('BaseRuntimeMetadata.severity');
  const time = typeof meta.timestamp === 'string' ? Date.parse(meta.timestamp) : Number.NaN;
  if (Number.isNaN(time)) throw new Unread('BaseRuntimeMetadata.timestamp');
  const namespace = nonEmpty(k8s.namespace, 'RuntimeK8sDetails.namespace');
  const pod = nonEmpty(k8s.podName, 'RuntimeK8sDetails.podName');
  const container = nonEmpty(k8s.containerName, 'RuntimeK8sDetails.containerName');

  const workloadKind = text(k8s.workloadKind);
  const workloadName = text(k8s.workloadName);
  const workload =
    workloadKind === undefined || workloadName === undefined
      ? null
      : { namespace: cutText(text(k8s.workloadNamespace) ?? namespace), kind: cutText(workloadKind), name: cutText(workloadName) };

  return {
    ruleId: cutText(ruleId),
    ruleName: cutText(ruleName),
    severity,
    at: new Date(time).toISOString(),
    namespace: cutText(namespace),
    pod: cutText(pod),
    container: cutText(container),
    workload,
    message: cutText(message),
    process: processText(field(value.RuntimeProcessDetails, 'processTree')),
  };
}
