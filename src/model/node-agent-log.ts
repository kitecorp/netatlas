/** The most bytes one read of a node agent's log asks for, so a log of any size is read in parts netatlas can hold. */
export const LOG_LIMIT_BYTES = 4 * 1024 * 1024;

/** The lines the first read of a node agent pod takes, before netatlas knows where it stopped. */
export const FIRST_TAIL_LINES = 1000;

const NANOS_PER_SECOND = 1_000_000_000n;

/** The last whole line read of one node agent pod: its kubelet time in nanoseconds since 1970, and how many lines read carry that exact time. */
export interface LogCursor {
  readonly at: bigint;
  readonly seenAt: number;
}

// RFC3339 as the kubelet writes it: up to nine digits of the second, and UTC or an offset.
const KUBELET_TIME = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

/** The kubelet's prefix time in nanoseconds since 1970 (UTC or an offset); null for text that is not one. */
export function kubeletTime(prefix: string): bigint | null {
  const match = KUBELET_TIME.exec(prefix);
  if (match === null) return null;
  const [, seconds = '', fraction = '', zone = ''] = match;
  // Date keeps milliseconds only, so the whole seconds go through it and the nanoseconds are added as digits.
  const ms = Date.parse(`${seconds}${zone}`);
  if (Number.isNaN(ms)) return null;
  return (BigInt(ms) / 1000n) * NANOS_PER_SECOND + BigInt(fraction.padEnd(9, '0'));
}

/** sinceTime for the API server: the cursor's second, in UTC. */
export function sinceTimeOf(at: bigint): string {
  const seconds = Number(at / NANOS_PER_SECOND);
  return new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The path of one read of a node agent pod's log. */
export function logPath(namespace: string, pod: string, cursor: LogCursor | null): string {
  const from = cursor === null ? `tailLines=${FIRST_TAIL_LINES}` : `sinceTime=${encodeURIComponent(sinceTimeOf(cursor.at))}`;
  return `/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(pod)}/log?container=node-agent&timestamps=true&limitBytes=${LOG_LIMIT_BYTES}&${from}`;
}

export interface LogRead {
  /** The text of each whole line after the cursor, without its prefix, in order. */
  readonly lines: readonly string[];
  readonly cursor: LogCursor | null;
  /** 1 when this read could not hold what one second wrote and went on at the next second, else 0. */
  readonly skipped: number;
  /** The kubelet time of the answer's first whole line, as an ISO time to the millisecond; null with no whole line. */
  readonly firstAt: string | null;
  /** How many whole lines the answer held, alert or not, read before or not. */
  readonly whole: number;
}

/** A line split at the kubelet's prefix; null when the line starts with no time. */
function stamped(line: string): { readonly at: bigint; readonly text: string } | null {
  const space = line.indexOf(' ');
  const at = kubeletTime(space < 0 ? line : line.slice(0, space));
  return at === null ? null : { at, text: space < 0 ? '' : line.slice(space + 1) };
}

const isoOf = (at: bigint): string => new Date(Number(at / 1_000_000n)).toISOString();

/** The first nanosecond of the second after the one `at` falls in, with nothing seen at it yet. */
const nextSecond = (at: bigint): LogCursor => ({ at: (at / NANOS_PER_SECOND + 1n) * NANOS_PER_SECOND, seenAt: 0 });

/**
 * Reads one answer of the log after the cursor. The kubelet takes sinceTime in whole seconds and returns every line not
 * before it, so the lines up to the cursor come again and are left out: those before its time, and the first `seenAt`
 * of those at its time. `limitReached`: the answer's length in bytes reached LOG_LIMIT_BYTES, so its last line may be
 * cut. A last part with no newline is never read, and the next read gets it whole.
 *
 * An answer at the limit with no whole new line can never be passed from inside its second: asked for that second
 * again, the kubelet sends the same bytes again. So the read goes on at the next second after the later of the cursor
 * and the cut line, and counts one skip: the rest of the second it could not hold is not read.
 */
export function readLog(text: string, cursor: LogCursor | null, limitReached: boolean): LogRead {
  const parts = text.split('\n');
  const rest = parts.pop() ?? '';
  const lines: string[] = [];
  let last = cursor;
  let again = 0;
  let firstAt: string | null = null;

  /** Whether a line at `at` comes after the cursor, counting the lines at the cursor's own time as they come. */
  const isNew = (at: bigint): boolean => {
    if (cursor === null || at > cursor.at) return true;
    if (at < cursor.at) return false;
    again += 1;
    return again > cursor.seenAt;
  };
  const moveTo = (at: bigint): LogCursor => (last !== null && last.at === at ? { at, seenAt: last.seenAt + 1 } : { at, seenAt: 1 });

  for (const part of parts) {
    const line = stamped(part);
    if (line === null) continue;
    firstAt ??= isoOf(line.at);
    if (!isNew(line.at)) continue;
    lines.push(line.text);
    last = moveTo(line.at);
  }

  const read = { lines, firstAt, whole: parts.length };
  if (!limitReached || lines.length > 0) return { ...read, cursor: last, skipped: 0 };
  const cutAt = stamped(rest)?.at ?? null;
  const later = cutAt === null ? (cursor?.at ?? null) : cursor === null || cutAt > cursor.at ? cutAt : cursor.at;
  // With no time at all to go on from, the read cannot tell which second it could not hold.
  if (later === null) return { ...read, cursor: last, skipped: 0 };
  return { ...read, cursor: nextSecond(later), skipped: 1 };
}
