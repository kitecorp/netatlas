import { DAY_MS } from './alerts-status';

/** The most bytes one read of a node agent's log asks for, so a log of any size is read in parts netatlas can hold. */
export const LOG_LIMIT_BYTES = 4 * 1024 * 1024;

/** The lines a read takes after a node's clock went back, when a read since the cursor would return old lines first. */
export const BACK_TAIL_LINES = 1000;

/**
 * How far back the first read of a node agent pod reaches, in the running container and in an ended one that finished
 * within them: the 24 hours the page counts, so no count misses their start. A first read still misses what one read
 * cannot hold: of an ended container that wrote more than 4 MiB in them, the first read takes the oldest 4 MiB, and the
 * rest is not read while a container runs. A pod whose container waits has its ordinary reads answered from the ended
 * container, so the rest is read on there at the next polls.
 */
export const FIRST_READ_MS = DAY_MS;

const NANOS_PER_SECOND = 1_000_000_000n;

/**
 * Where the reads of one node agent pod's log stand. A line is told by its place, not by its time alone: the cursor's
 * line is the `seenAt`-th line dated exactly `at` in file order (none when `seenAt` is 0, after a skipped second).
 */
export interface LogCursor {
  /** The kubelet time of the last line read, in nanoseconds since 1970. */
  readonly at: bigint;
  readonly seenAt: number;
  /** The newest time read so far: while `at` is more than a second behind it, the clock went back and reads take the newest lines. */
  readonly highest: bigint;
  /** The earliest second a read since a time may ask from: the second before it filled a whole read. */
  readonly floor?: bigint;
}

/** One read of a log: from a whole second (in nanoseconds), or its newest lines. */
export type LogRequest = { readonly kind: 'since'; readonly second: bigint } | { readonly kind: 'tail'; readonly lines: number };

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

/** The first nanosecond of the second `at` falls in. */
const secondOf = (at: bigint): bigint => (at / NANOS_PER_SECOND) * NANOS_PER_SECOND;

/** sinceTime for the API server: the cursor's second, in UTC. */
export function sinceTimeOf(at: bigint): string {
  const seconds = Number(at / NANOS_PER_SECOND);
  return new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** A kubelet time as an ISO time, rounded down to the millisecond. */
export const isoOf = (at: bigint): string => new Date(Number(at / 1_000_000n)).toISOString();

/** The first read of a pod: the whole second 24 hours before `now`, so the read covers every hour the page counts. */
export function firstRequest(now: number): LogRequest {
  return { kind: 'since', second: BigInt(Math.floor((now - FIRST_READ_MS) / 1000)) * NANOS_PER_SECOND };
}

/**
 * The second a read from a time asks for after `cursor`: one second before the cursor's second, so a line written out
 * of time order just before the cursor is still returned, but never before the floor: that second filled a whole read,
 * and asking it again meets the same bytes. The read and the request both use it, so they cannot drift.
 */
function sinceSecond(cursor: LogCursor): bigint {
  const margin = secondOf(cursor.at) - NANOS_PER_SECOND;
  return cursor.floor !== undefined && cursor.floor > margin ? cursor.floor : margin;
}

/**
 * The read after `cursor`. While the clock is back, a read since the cursor would return the old lines dated after it
 * before the new ones, and could fill 4 MiB with lines already read, so it takes the newest lines. A read from one second
 * before the cursor's second returns every line of the cursor's second and the next, so a smaller distance, such as two
 * streams stamped a moment out of order, is read by place. netatlas sees a step back of the clock when a read brings no
 * new line and the newest line is dated more than a second before the second of the last line read (`wentBack`). A step
 * that falls below the second a read asks from, and is shorter than the wait to the next poll, is not seen: the read
 * brings the lines after the step, and the lines dated between where the clock fell and that second are missed with no
 * note.
 */
export function nextRequest(cursor: LogCursor): LogRequest {
  if (secondOf(cursor.highest) > secondOf(cursor.at) + NANOS_PER_SECOND) return { kind: 'tail', lines: BACK_TAIL_LINES };
  return { kind: 'since', second: sinceSecond(cursor) };
}

/** The path of one read of a node agent pod's log; `previous` asks for the container that ran before the running one. */
export function logPath(namespace: string, pod: string, request: LogRequest, previous: boolean): string {
  const from = request.kind === 'since' ? `sinceTime=${encodeURIComponent(sinceTimeOf(request.second))}` : `tailLines=${request.lines}`;
  return `/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(pod)}/log?container=node-agent${previous ? '&previous=true' : ''}&timestamps=true&limitBytes=${LOG_LIMIT_BYTES}&${from}`;
}

/** A whole line of the log: its kubelet time and its text without the time. */
export interface LogLine {
  readonly at: bigint;
  readonly text: string;
}

export interface LogRead {
  /** The new whole lines, in file order. */
  readonly lines: readonly LogLine[];
  readonly cursor: LogCursor | null;
  /** Whether the answer held the cursor's place; when not, a since read took only the lines dated after it, and a tail read every whole line. */
  readonly found: boolean;
  /** The second skipped, as an ISO time of its start, when the answer reached the limit and held no new whole line. */
  readonly skipped: string | null;
  readonly limitReached: boolean;
}

/** A line split at the kubelet's prefix; null when the line starts with no time. */
function stamped(line: string): LogLine | null {
  const space = line.indexOf(' ');
  const at = kubeletTime(space < 0 ? line : line.slice(0, space));
  return at === null ? null : { at, text: space < 0 ? '' : line.slice(space + 1) };
}

const later = (a: bigint, b: bigint): bigint => (a > b ? a : b);

/**
 * `cursor` with its floor, left out once no read since a time could ask below it: the floor then holds nothing back.
 * While the clock is back `at` falls below it and it stays, so the reads after the clock passes it still start there.
 */
function withFloor(cursor: LogCursor, floor: bigint | undefined): LogCursor {
  const { floor: _old, ...rest } = cursor;
  return floor === undefined || secondOf(cursor.at) - NANOS_PER_SECOND >= floor ? rest : { ...rest, floor };
}

/**
 * The index of the cursor's line among `lines`, null when the answer does not hold it. After a skipped second there is
 * no line to find, and on a read of the newest lines the place is the last line dated within the skipped second: every
 * line read or skipped comes before it, and lines of later seconds before it in the file were never read.
 */
function placeOf(lines: readonly LogLine[], cursor: LogCursor): number | null {
  let seen = 0;
  const skipped = cursor.at - NANOS_PER_SECOND;
  const index =
    cursor.seenAt === 0
      ? lines.findLastIndex((l) => l.at >= skipped && l.at < cursor.at)
      : lines.findIndex((l) => l.at === cursor.at && ++seen === cursor.seenAt);
  return index < 0 ? null : index;
}

/** The indexes of `lines` for which `keep` holds. */
const indexesWhere = (lines: readonly LogLine[], keep: (line: LogLine, index: number) => boolean): number[] => lines.flatMap((l, i) => (keep(l, i) ? [i] : []));

/**
 * The new lines of an answer, by index. With no cursor every line is new. After a skipped second a since read starts
 * where the cursor stands, so every line dated at or after it is new. Otherwise the lines after the cursor's place are,
 * when the answer holds it. When it does not, a since read takes the lines dated after the cursor, since its answer may
 * hold lines from before it that the margin brought back; a tail read takes every whole line, since the newest lines of
 * one log all come after a line they do not hold, unless it was cut at the limit: the place may then lie past the cut,
 * and taking the lines could send some twice.
 */
function freshOf(lines: readonly LogLine[], cursor: LogCursor | null, limitReached: boolean, kind: LogRequest['kind']): { fresh: readonly number[]; found: boolean } {
  if (cursor === null) return { fresh: indexesWhere(lines, () => true), found: true };
  if (cursor.seenAt === 0 && kind === 'since') return { fresh: indexesWhere(lines, (l) => l.at >= cursor.at), found: true };
  const place = placeOf(lines, cursor);
  if (place !== null) return { fresh: indexesWhere(lines, (_, i) => i > place), found: true };
  if (kind === 'tail') return { fresh: limitReached ? [] : indexesWhere(lines, () => true), found: false };
  return { fresh: indexesWhere(lines, (l) => l.at > cursor.at), found: false };
}

/**
 * The cursor at line `index`: its time and its place among the lines of that time, counted from the answer's start.
 * On a read of the newest lines the count starts at the answer's first line: when lines stamped at the same nanosecond
 * as the cursor's line come before the answer, the count is short, and the next read finds an earlier line as the place
 * and sends the lines after it again. It needs lines stamped at the same nanosecond.
 */
function cursorAt(lines: readonly LogLine[], index: number, highest: bigint, floor: bigint | undefined): LogCursor {
  const at = lines[index]?.at ?? 0n;
  const seenAt = lines.slice(0, index + 1).filter((l) => l.at === at).length;
  return withFloor({ at, seenAt, highest: later(highest, at) }, floor);
}

/**
 * Reads one answer of the log after the cursor; `kind` is the kind of the read that asked for it, which decides what a
 * missing place means. `limitReached`: the answer's length in bytes reached LOG_LIMIT_BYTES, so its last line may be
 * cut. A last part with no newline is never read, and the next read gets it whole.
 *
 * A since answer at the limit with no whole new line: asked for a second again, the kubelet sends the same bytes again.
 * A read that asked one second before the cursor's second met bytes of that earlier second, so the floor rises to the
 * cursor's own second and the next read asks from there: only a read of the cursor's own second can show that one second
 * fills a whole read. A read that asked from the cursor's second whose cut line is in a later second passed
 * over no line, so the reads go on at the cut line's second, where the cut line is read from its start. Otherwise the
 * cursor's second filled the 4 MiB of a read (it may hold up to one line less, when the cut falls inside the next line's
 * time): the read goes on at the next second and names that second as skipped, since the rest of it may not be read. A
 * tail read never skips: only a read since a time can go on to the next second.
 */
export function readLog(text: string, cursor: LogCursor | null, limitReached: boolean, kind: LogRequest['kind']): LogRead {
  const parts = text.split('\n');
  const rest = parts.pop() ?? '';
  const lines = parts.map(stamped).filter((l): l is LogLine => l !== null);
  const { fresh, found } = freshOf(lines, cursor, limitReached, kind);
  const read = { lines: fresh.map((i) => lines[i]).filter((l): l is LogLine => l !== undefined), found, limitReached };

  const lastIndex = fresh.at(-1);
  if (lastIndex !== undefined) {
    const newest = read.lines.reduce((max, l) => later(max, l.at), cursor?.highest ?? 0n);
    return { ...read, cursor: cursorAt(lines, lastIndex, newest, cursor?.floor), skipped: null };
  }
  const kept = cursor === null ? null : withFloor(cursor, cursor.floor);
  if (!limitReached || kind === 'tail') return { ...read, cursor: kept, skipped: null };

  if (cursor !== null && sinceSecond(cursor) < secondOf(cursor.at)) {
    const own = secondOf(cursor.at);
    return { ...read, cursor: withFloor(cursor, later(cursor.floor ?? own, own)), skipped: null };
  }
  const cutAt = stamped(rest)?.at ?? null;
  if (cursor !== null && cutAt !== null && secondOf(cutAt) > secondOf(cursor.at)) {
    const second = secondOf(cutAt);
    return { ...read, cursor: { at: second, seenAt: 0, highest: later(cursor.highest, second), floor: later(cursor.floor ?? second, second) }, skipped: null };
  }
  const passed = cutAt === null ? (cursor?.at ?? null) : cursor === null ? cutAt : later(cutAt, cursor.at);
  // With no time at all to go on from, the read cannot tell which second it could not hold.
  if (passed === null) return { ...read, cursor: kept, skipped: null };
  const next = secondOf(passed) + NANOS_PER_SECOND;
  const floor = cursor?.floor !== undefined ? later(cursor.floor, next) : next;
  return { ...read, cursor: { at: next, seenAt: 0, highest: later(cursor?.highest ?? next, next), floor }, skipped: isoOf(secondOf(passed)) };
}

/**
 * Whether a one-line read of the newest line shows the clock went back: its line is dated before one second less than
 * the second of `cursor.at`, which no read since the cursor can return. After a skipped second that is the skipped
 * second itself, whose lines may be the log's last ones and are no step back. The floor plays no part: a line in the
 * second below it is in the skipped or the margin second.
 */
export function wentBack(probe: string, cursor: LogCursor): boolean {
  const last = probe.split('\n').filter((l) => l !== '').at(-1);
  const line = last === undefined ? null : stamped(last);
  return line !== null && line.at < secondOf(cursor.at) - NANOS_PER_SECOND;
}
