import { describe, expect, it } from 'vitest';
import { firstRequest, kubeletTime, type LogCursor, type LogRead, type LogRequest, logPath, nextRequest, readLog, sinceTimeOf, wentBack } from './node-agent-log';

const A = '2026-12-05T10:00:00.100000000Z A\n';
const B = '2026-12-05T10:00:00.200000000Z B\n';
const C = '2026-12-05T10:00:00.300000000Z C\n';
/** A line that one read cannot hold: it fills the whole answer, so the answer ends inside it. */
const LONG = '2026-12-05T10:00:00.100000000Z xxxxx';
/** The first nanosecond of 10:00:01, where a read goes on after a second it could not hold. */
const NEXT_SECOND = 1796464801000000000n;

/** 10:00:00 on 5 December 2026, in nanoseconds since 1970. */
const TEN = 1796464800000000000n;
/** 09:59:59, the second before TEN, in nanoseconds since 1970. */
const BEFORE = 1796464799000000000n;
/** The time `ms` milliseconds after 10:00:00 (before it when negative), in nanoseconds. */
const t = (ms: number): bigint => TEN + BigInt(ms) * 1_000_000n;
/** A kubelet line written at 10:00:`secs` UTC, `secs` being seconds and milliseconds such as '04.500'. */
const at10 = (secs: string, text: string): string => `2026-12-05T10:00:${secs}000000Z ${text}\n`;
/** A cursor at `at` that is the newest time read unless `highest` says the clock went back since. */
const cursorAt = (at: bigint, seenAt = 1, highest = at): LogCursor => ({ at, seenAt, highest });

/** The cursor a skipped second leaves: the next second, no line seen at it, nothing newer read, and no read asking before it. */
const AFTER_SKIP: LogCursor = { at: NEXT_SECOND, seenAt: 0, highest: NEXT_SECOND, floor: NEXT_SECOND };

const PATH = '/api/v1/namespaces/kubescape/pods/node-agent-abcde/log?container=node-agent';
const LIMIT = 'timestamps=true&limitBytes=4194304';

describe("the kubelet's time before a line", () => {
  it.each<[string, string, bigint | null]>([
    ['in UTC with nanoseconds', '2026-12-05T10:00:00.123456789Z', 1796464800123456789n],
    ['with an offset from UTC', '2026-12-05T12:00:00.000000000+02:00', 1796464800000000000n],
    ['in whole seconds', '2026-12-05T10:00:00Z', 1796464800000000000n],
    ['text that is not a time', 'yesterday', null],
  ])('%s', (_case, prefix, expected) => {
    expect(kubeletTime(prefix)).toBe(expected);
  });
});

// The API server passes the time on to the kubelet in whole seconds, so a read starts at a whole second.
it('asks for the lines since the second of the last line read, in UTC', () => {
  expect(sinceTimeOf(1796464800123456789n)).toBe('2026-12-05T10:00:00Z');
});

describe('the request of a node agent pod that is read for the first time', () => {
  it('asks for the last 24 hours, from the second of that time', () => {
    expect(firstRequest(Date.parse('2026-12-05T10:00:30.000Z'))).toStrictEqual<LogRequest>({ kind: 'since', second: 1796378430000000000n });
  });

  it('rounds the start of the 24 hours down to the second', () => {
    expect(firstRequest(Date.parse('2026-12-05T10:00:30.789Z'))).toStrictEqual<LogRequest>({ kind: 'since', second: 1796378430000000000n });
  });
});

describe('the request of a node agent pod that was read before', () => {
  // The kubelet returns lines by time and a line written out of time order within one second of the cursor would be
  // missed, so a read starts one second before the cursor's second.
  it('asks from one second before the second of the last line read', () => {
    expect(nextRequest(cursorAt(1796464800123456789n))).toStrictEqual<LogRequest>({ kind: 'since', second: 1796464799000000000n });
  });

  // Asked for a second again, the kubelet sends the same lines again: after a skip the read goes on at the next second.
  it('asks from the second itself after a skipped second, with no margin', () => {
    expect(nextRequest(AFTER_SKIP)).toStrictEqual<LogRequest>({ kind: 'since', second: NEXT_SECOND });
  });

  // The second before the last line read held the burst that was skipped: the margin must not ask it again.
  it('asks from the second after a skip, not from the skipped one, while the last line read is in it', () => {
    expect(nextRequest({ at: t(1500), seenAt: 1, highest: t(1500), floor: NEXT_SECOND })).toStrictEqual<LogRequest>({ kind: 'since', second: NEXT_SECOND });
  });

  // While the last line read is older than the newest time read, the clock went back and has not passed it: a read
  // since the cursor would return the old lines first, and could fill 4 MiB with lines already read.
  it('asks for the newest 1,000 lines while the clock has not passed the newest time read', () => {
    expect(nextRequest(cursorAt(1796464800123456789n, 1, 1796464900000000000n))).toStrictEqual<LogRequest>({ kind: 'tail', lines: 1000 });
  });

  // Two streams of one container are stamped apart, so a last line can be dated a moment before the line above it with
  // no clock step. A read from one second before the last line's second returns every line of that second and the next,
  // so only a newest time further ahead than that needs the newest lines; a real step back is still found by the one-line read of the newest line.
  it.each<[string, LogCursor, LogRequest]>([
    ['a last line stamped before the line above it, in the same second', { at: t(299), seenAt: 1, highest: t(300) }, { kind: 'since', second: BEFORE }],
    ["a last line in the second before the newest time read's", { at: t(900), seenAt: 1, highest: t(1100) }, { kind: 'since', second: BEFORE }],
    ["a last line two seconds before the newest time read's second", { at: t(900), seenAt: 1, highest: t(2000) }, { kind: 'tail', lines: 1000 }],
  ])('asks from one second before the last line\'s second while the newest time read is within the next second, and for the newest 1,000 lines once it is further: %s', (_case, cursor, expected) => {
    expect(nextRequest(cursor)).toStrictEqual(expected);
  });
});

describe('the path of a read of a node agent pod', () => {
  it('asks from the start of the last 24 hours on the first read', () => {
    expect(logPath('kubescape', 'node-agent-abcde', firstRequest(Date.parse('2026-12-05T10:00:30.000Z')), false)).toBe(`${PATH}&${LIMIT}&sinceTime=2026-12-04T10%3A00%3A30Z`);
  });

  it('asks for the previous container between the container and the limits', () => {
    expect(logPath('kubescape', 'node-agent-abcde', firstRequest(Date.parse('2026-12-05T10:00:30.000Z')), true)).toBe(`${PATH}&previous=true&${LIMIT}&sinceTime=2026-12-04T10%3A00%3A30Z`);
  });

  it('asks from one second before the second of the last line read after that', () => {
    const request = nextRequest(cursorAt(1796464800123456789n));

    expect([request, logPath('kubescape', 'node-agent-abcde', request, false)]).toStrictEqual([{ kind: 'since', second: 1796464799000000000n }, `${PATH}&${LIMIT}&sinceTime=2026-12-05T09%3A59%3A59Z`]);
  });

  it('asks for the newest 1,000 lines after a clock went back', () => {
    const request = nextRequest(cursorAt(1796464800123456789n, 1, 1796464900000000000n));

    expect([request, logPath('kubescape', 'node-agent-abcde', request, false)]).toStrictEqual([{ kind: 'tail', lines: 1000 }, `${PATH}&${LIMIT}&tailLines=1000`]);
  });

  it('asks for one line to find where the clock is', () => {
    expect(logPath('kubescape', 'node-agent-abcde', { kind: 'tail', lines: 1 }, false)).toBe(`${PATH}&${LIMIT}&tailLines=1`);
  });

  // A name read from the cluster stays inside its own segment of the path.
  it('encodes the namespace and the pod', () => {
    expect(logPath('a/b', 'p?q', { kind: 'tail', lines: 1 }, false)).toBe('/api/v1/namespaces/a%2Fb/pods/p%3Fq/log?container=node-agent&timestamps=true&limitBytes=4194304&tailLines=1');
  });
});

describe('a read of the log', () => {
  it.each<[string, string, LogCursor | null, boolean, LogRead]>([
    [
      'the first read takes every whole line',
      A + B,
      null,
      false,
      { lines: [{ at: t(100), text: 'A' }, { at: t(200), text: 'B' }], cursor: cursorAt(t(200)), skipped: null, found: true, limitReached: false },
    ],
    // The kubelet returns every line not before the time asked for, so the line the last read ended on comes again.
    [
      'a later read leaves out the line it read before',
      A + B + C,
      cursorAt(t(200)),
      false,
      { lines: [{ at: t(300), text: 'C' }], cursor: cursorAt(t(300)), skipped: null, found: true, limitReached: false },
    ],
    [
      'of two lines at one time, a later read leaves out only the one it read before',
      B + '2026-12-05T10:00:00.200000000Z B2\n',
      cursorAt(t(200)),
      false,
      { lines: [{ at: t(200), text: 'B2' }], cursor: { at: t(200), seenAt: 2, highest: t(200) }, skipped: null, found: true, limitReached: false },
    ],
    [
      'two lines at one time on a first read are two places at that time',
      '2026-12-05T10:00:00.100000000Z A\n2026-12-05T10:00:00.100000000Z A2\n',
      null,
      false,
      { lines: [{ at: t(100), text: 'A' }, { at: t(100), text: 'A2' }], cursor: { at: t(100), seenAt: 2, highest: t(100) }, skipped: null, found: true, limitReached: false },
    ],
    // The answer stopped at the limit inside a line: the next read starts at the last whole line and gets the cut one whole.
    [
      'a last line cut at the limit is not read',
      A + '2026-12-05T10:00:00.200000000Z {"Rule',
      null,
      true,
      { lines: [{ at: t(100), text: 'A' }], cursor: cursorAt(t(100)), skipped: null, found: true, limitReached: true },
    ],
    // Below the limit the line is still being written: the next read gets it whole.
    [
      'a single line the node agent is still writing is left for the next read',
      LONG,
      null,
      false,
      { lines: [], cursor: null, skipped: null, found: true, limitReached: false },
    ],
    [
      'a line with no time before it is passed over',
      'no prefix here\n' + A,
      null,
      false,
      { lines: [{ at: t(100), text: 'A' }], cursor: cursorAt(t(100)), skipped: null, found: true, limitReached: false },
    ],
    // The cursor names a line and the answer holds none.
    ['an empty answer keeps the cursor', '', cursorAt(5n, 2), false, { lines: [], cursor: cursorAt(5n, 2), skipped: null, found: false, limitReached: false }],
  ])('%s', (_case, text, cursor, limitReached, expected) => {
    expect(readLog(text, cursor, limitReached, 'since')).toStrictEqual(expected);
  });
});

// A line is new when it comes after the cursor's line in the answer, whatever its time: two lines written out of time
// order across a second's edge are both read, and a line written after the clock went back is read.
describe('a line read twice is told from a new one by its place', () => {
  it('leaves out the line the cursor names and every line before it, and finds that line', () => {
    expect(readLog(at10('00.100', 'a') + at10('00.200', 'b') + at10('00.300', 'c'), cursorAt(t(200)), false, 'since')).toStrictEqual<LogRead>({
      lines: [{ at: t(300), text: 'c' }],
      cursor: cursorAt(t(300)),
      found: true,
      skipped: null,
      limitReached: false,
    });
  });

  // Written after the cursor's line, stamped before its time: a time test alone would lose the line at 00.850.
  it('reads a line written after the cursor but stamped before it', () => {
    expect(readLog(at10('00.900', 'cursor') + at10('00.850', 'early') + at10('01.000', 'late'), cursorAt(t(900)), false, 'since')).toStrictEqual<LogRead>({
      lines: [{ at: t(850), text: 'early' }, { at: t(1000), text: 'late' }],
      cursor: cursorAt(t(1000)),
      found: true,
      skipped: null,
      limitReached: false,
    });
  });

  it('of two lines at one time reads the second after the first was read', () => {
    expect(readLog(at10('00.500', 'first') + at10('00.500', 'second') + at10('00.600', 'next'), cursorAt(t(500)), false, 'since')).toStrictEqual<LogRead>({
      lines: [{ at: t(500), text: 'second' }, { at: t(600), text: 'next' }],
      cursor: cursorAt(t(600)),
      found: true,
      skipped: null,
      limitReached: false,
    });
  });

  // A rotated file or a new container no longer holds the line: only what is dated after the cursor can be new.
  it('takes the lines dated after the cursor when its line is not in the answer, and says it was not found', () => {
    expect(readLog(at10('00.400', 'old') + at10('00.700', 'new'), cursorAt(t(500)), false, 'since')).toStrictEqual<LogRead>({
      lines: [{ at: t(700), text: 'new' }],
      cursor: cursorAt(t(700)),
      found: false,
      skipped: null,
      limitReached: false,
    });
  });

  // The previous container's log is one file read once: its lines after the cursor are kept once.
  it("reads the previous container's log after the cursor once", () => {
    expect(readLog(at10('00.300', 'a') + at10('00.500', 'cursor') + at10('00.800', 'b'), cursorAt(t(500)), false, 'since')).toStrictEqual<LogRead>({
      lines: [{ at: t(800), text: 'b' }],
      cursor: cursorAt(t(800)),
      found: true,
      skipped: null,
      limitReached: false,
    });
  });
});

// The node's clock stepped back: the lines written after the step are dated before the cursor, and the cursor's own
// time stays the newest time read, so reads of the newest lines go on until the clock passes it.
describe('a clock that went back', () => {
  const CURSOR = cursorAt(t(5000));

  it.each<[string, string, boolean]>([
    ['a line dated before the second a read would start from', '2026-12-05T10:00:03.999999999Z x', true],
    ['a line dated before that second followed by its newline', '2026-12-05T10:00:03.999999999Z x\n', true],
    ['a line dated at the second a read would start from', '2026-12-05T10:00:04.000000000Z x', false],
    ['a line dated at that second followed by its newline', '2026-12-05T10:00:04.000000000Z x\n', false],
    ['a line dated after the cursor', '2026-12-05T10:00:06.000000000Z x\n', false],
    ['no line', '', false],
  ])('a one-line read with %s: %s', (_case, probe, expected) => {
    expect(wentBack(probe, CURSOR)).toBe(expected);
  });

  // After a skip the cursor stands at the next second, and the log's last lines may be those of the skipped second: a
  // line dated within that second is no step back, one dated before it is.
  it.each<[string, string, boolean]>([
    ['before the second skipped', '2026-12-05T09:59:59.900000000Z x\n', true],
    ['within the second skipped', '2026-12-05T10:00:00.900000000Z x\n', false],
    ['at the second', '2026-12-05T10:00:01.000000000Z x\n', false],
  ])('after a skipped second a one-line read dated %s', (_case, probe, expected) => {
    expect(wentBack(probe, AFTER_SKIP)).toBe(expected);
  });

  it('reads the lines after the step, after the cursor line', () => {
    const text = at10('04.500', 'old') + at10('05.000', 'cursor') + at10('01.000', 'x') + at10('01.500', 'y');

    expect(readLog(text, CURSOR, false, 'tail')).toStrictEqual<LogRead>({
      lines: [{ at: t(1000), text: 'x' }, { at: t(1500), text: 'y' }],
      cursor: { at: t(1500), seenAt: 1, highest: t(5000) },
      found: true,
      skipped: null,
      limitReached: false,
    });
  });

  it('reads on while it is back, and keeps the newest time read', () => {
    const text = at10('01.500', 'cursor') + '2026-12-05T09:59:50.000000000Z p\n2026-12-05T09:59:50.100000000Z q\n';

    expect(readLog(text, { at: t(1500), seenAt: 1, highest: t(5000) }, false, 'tail')).toStrictEqual<LogRead>({
      lines: [{ at: t(-10000), text: 'p' }, { at: t(-9900), text: 'q' }],
      cursor: { at: t(-9900), seenAt: 1, highest: t(5000) },
      found: true,
      skipped: null,
      limitReached: false,
    });
  });

  // More than 1,000 lines were written since the last read: the cursor's line is no longer among the newest 1,000.
  it("says the cursor's line was not found when the newest lines do not hold it", () => {
    expect(readLog(at10('02.000', 'x') + at10('02.100', 'y'), { at: t(1500), seenAt: 1, highest: t(5000) }, false, 'tail')).toStrictEqual<LogRead>({
      lines: [{ at: t(2000), text: 'x' }, { at: t(2100), text: 'y' }],
      cursor: { at: t(2100), seenAt: 1, highest: t(5000) },
      found: false,
      skipped: null,
      limitReached: false,
    });
  });

  it('moves the newest time read when a line is newer than it', () => {
    expect(readLog(at10('05.000', 'cursor') + at10('06.000', 'next'), CURSOR, false, 'since').cursor).toStrictEqual(cursorAt(t(6000)));
  });

  // The first read after the step: the newest lines hold no line of before it, and every line of a log comes after a
  // line it does not hold.
  it("takes every line of newest lines that do not hold the cursor's line, at the first read after the step", () => {
    expect(readLog(at10('01.000', 'x') + at10('01.500', 'y'), CURSOR, false, 'tail')).toStrictEqual<LogRead>({
      lines: [{ at: t(1000), text: 'x' }, { at: t(1500), text: 'y' }],
      cursor: { at: t(1500), seenAt: 1, highest: t(5000) },
      found: false,
      skipped: null,
      limitReached: false,
    });
  });

  // The cursor's line may lie past the cut, and taking the lines could send some twice; only a read from a second can
  // go on to the next second, so a read of the newest lines never skips.
  it("takes no line of newest lines cut at the limit that do not hold the cursor's line, and makes no skip", () => {
    const cursor = { at: t(1500), seenAt: 1, highest: t(5000) };

    expect(readLog(at10('04.000', 'old') + '2026-12-05T10:00:04.500000000Z {"Rule', cursor, true, 'tail')).toStrictEqual<LogRead>({
      lines: [],
      cursor,
      found: false,
      skipped: null,
      limitReached: true,
    });
  });

  // After a skip every line before the skipped second was read or given up, so the place is the last line of that second.
  it('after a skipped second, takes the newest lines after the last line of that second', () => {
    expect(readLog(at10('00.900', 'skipped') + '2026-12-05T09:59:50.000000000Z p\n', AFTER_SKIP, false, 'tail')).toStrictEqual<LogRead>({
      lines: [{ at: t(-10000), text: 'p' }],
      cursor: { at: t(-10000), seenAt: 1, highest: NEXT_SECOND, floor: NEXT_SECOND },
      found: true,
      skipped: null,
      limitReached: false,
    });
  });

  // Lines of later seconds that stand before the step in the file were written before the skipping read stopped inside
  // the skipped second: they were neither read nor skipped, so the place is the last line within that second.
  it('after a skipped second, the newest lines are read after the last line within that second, with the lines of later seconds written before the step', () => {
    const text = at10('00.900', 'skipped') + at10('05.000', 'a') + at10('10.000', 'b') + '2026-12-05T09:59:51.000000000Z c\n';

    expect(readLog(text, AFTER_SKIP, false, 'tail')).toStrictEqual<LogRead>({
      lines: [{ at: t(5000), text: 'a' }, { at: t(10000), text: 'b' }, { at: t(-9000), text: 'c' }],
      cursor: { at: t(-9000), seenAt: 1, highest: t(10000), floor: NEXT_SECOND },
      found: true,
      skipped: null,
      limitReached: false,
    });
  });

  it('after a skipped second, takes every line of newest lines that hold no line of that second', () => {
    expect(readLog('2026-12-05T09:59:50.000000000Z p\n2026-12-05T09:59:50.100000000Z q\n', AFTER_SKIP, false, 'tail')).toStrictEqual<LogRead>({
      lines: [{ at: t(-10000), text: 'p' }, { at: t(-9900), text: 'q' }],
      cursor: { at: t(-9900), seenAt: 1, highest: NEXT_SECOND, floor: NEXT_SECOND },
      found: false,
      skipped: null,
      limitReached: false,
    });
  });

  // Reads of the newest lines go on while the cursor is before the newest time read; a line dated after that time ends them.
  it('ends the reads of the newest lines at a line dated after the newest time read', () => {
    const read = readLog(at10('01.500', 'cursor') + at10('06.000', 'next'), { at: t(1500), seenAt: 1, highest: t(5000) }, false, 'tail');

    expect([read.cursor, read.cursor === null ? null : nextRequest(read.cursor)]).toStrictEqual([cursorAt(t(6000)), { kind: 'since', second: t(5000) }]);
  });
});

// A first read has no cursor: every whole line is new, and its time is the newest read.
it('a first read takes every whole line, and its last time is the newest read', () => {
  expect(readLog(at10('00.100', 'a') + at10('00.200', 'b'), null, false, 'since')).toStrictEqual<LogRead>({
    lines: [{ at: t(100), text: 'a' }, { at: t(200), text: 'b' }],
    cursor: cursorAt(t(200)),
    found: true,
    skipped: null,
    limitReached: false,
  });
});

// The kubelet cannot start a read inside a second: asked for a second again, it answers the same lines again. So an
// answer at the limit with no whole line that is new can only be passed by going on to the next second, leaving the rest
// of the second it could not hold unread, and naming that second.
describe('a read that cannot hold what one second wrote goes on to the next second', () => {
  // Each cursor's floor is its own second: the read asked from that second, so the answer it could not pass was written
  // within it. A read that asked one second earlier is no skip; the rows after this table hold that.
  it.each<[string, string, LogCursor, string, bigint, boolean]>([
    // What the kubelet answers to the second of a line passed before: the same line, cut the same way.
    ['the same long line answered again for a cursor at it is skipped', LONG, { ...cursorAt(t(100)), floor: TEN }, '2026-12-05T10:00:00.000Z', NEXT_SECOND, false],
    // A burst: the first read took the whole lines before the cut, and the read after gets the same answer again.
    [
      'a burst answered again with nothing new before its cut line is skipped',
      A + B + '2026-12-05T10:00:00.300000000Z {"Rule',
      { ...cursorAt(t(200)), floor: TEN },
      '2026-12-05T10:00:00.000Z',
      NEXT_SECOND,
      true,
    ],
    [
      'a burst whose cut line is at the time of the last line read is skipped',
      A + B + '2026-12-05T10:00:00.200000000Z {"Rule',
      { ...cursorAt(t(200)), floor: TEN },
      '2026-12-05T10:00:00.000Z',
      NEXT_SECOND,
      true,
    ],
    ['an answer at the limit that ends on a whole line, every line read before, is skipped', A + B, { ...cursorAt(t(200)), floor: TEN }, '2026-12-05T10:00:00.000Z', NEXT_SECOND, true],
  ])('%s', (_case, text, cursor, skippedSecond, nextAt, found) => {
    // A cursor never stands after the newest time read, and no read asks before the second it stands at.
    expect(readLog(text, cursor, true, 'since')).toStrictEqual<LogRead>({
      lines: [],
      cursor: { at: nextAt, seenAt: 0, highest: nextAt, floor: nextAt },
      found,
      skipped: skippedSecond,
      limitReached: true,
    });
  });

  it('a single line longer than the limit is skipped', () => {
    expect(readLog(LONG, null, true, 'since')).toStrictEqual<LogRead>({
      lines: [],
      cursor: { at: NEXT_SECOND, seenAt: 0, highest: NEXT_SECOND, floor: NEXT_SECOND },
      found: true,
      skipped: '2026-12-05T10:00:00.000Z',
      limitReached: true,
    });
  });

  // Nothing lies between the last line read and the cut line, so nothing was passed over. The next read asks from the cut
  // line's second and gets that line from its start: whole when it fits, else a skip of that second, which is then true.
  it("a cut line in a later second than the last line read is no skip, and the reads go on from the cut line's second", () => {
    expect(readLog(B + '2026-12-05T10:00:01.500000000Z {"Rule', { ...cursorAt(t(200)), floor: TEN }, true, 'since')).toStrictEqual<LogRead>({
      lines: [],
      cursor: { at: NEXT_SECOND, seenAt: 0, highest: NEXT_SECOND, floor: NEXT_SECOND },
      found: true,
      skipped: null,
      limitReached: true,
    });
  });

  // Going to the cut line's own second, not to the second after the last one read, keeps a long line written minutes
  // after a skip from moving the reads on by one second a poll.
  it('a long line dated seconds after a skipped second takes the reads to its own second at once', () => {
    expect(readLog('2026-12-05T10:00:05.200000000Z {"Rule', AFTER_SKIP, true, 'since')).toStrictEqual<LogRead>({
      lines: [],
      cursor: { at: t(5000), seenAt: 0, highest: t(5000), floor: t(5000) },
      found: true,
      skipped: null,
      limitReached: true,
    });
  });

  it('a skip names the second it left, a second away from the cursor that follows it', () => {
    expect(readLog(at10('00.500', 'cursor') + '2026-12-05T10:00:00.700000000Z {"Rule', { ...cursorAt(t(500)), floor: TEN }, true, 'since')).toStrictEqual<LogRead>({
      lines: [],
      cursor: { at: NEXT_SECOND, seenAt: 0, highest: NEXT_SECOND, floor: NEXT_SECOND },
      found: true,
      skipped: '2026-12-05T10:00:00.000Z',
      limitReached: true,
    });
  });

  // The read asked one second before the last line read's second and met bytes of that earlier second: asked again from
  // there, the kubelet answers the same burst, so the read is no skip. It asks from the second of the last line read next,
  // without the margin.
  it("a cut line in the second before the last line read's is no skip, and the next read asks from the second of the last line read", () => {
    const read = readLog('2026-12-05T10:00:00.800000000Z F\n2026-12-05T10:00:00.900000000Z {"Rule', cursorAt(t(1500)), true, 'since');

    expect([read, read.cursor === null ? null : nextRequest(read.cursor)]).toStrictEqual([
      { lines: [], cursor: { at: t(1500), seenAt: 1, highest: t(1500), floor: NEXT_SECOND }, found: false, skipped: null, limitReached: true },
      { kind: 'since', second: NEXT_SECOND },
    ]);
  });

  // Two seconds that hold more than one read together, each less than one read: the read that asked one second early
  // finds the last line read, yet the earlier second filled the answer. Only a read of the last line's own second can show
  // that one second holds more than one read takes, so this one skips nothing.
  it("a read at the limit that finds the last line read but no new whole line, asked one second before that line's second, is no skip, and the next read asks from that line's second", () => {
    const read = readLog(at10('00.100', 'burst') + at10('01.500', 'cursor') + '2026-12-05T10:00:01.700000000Z {"Rule', cursorAt(t(1500)), true, 'since');

    expect([read, read.cursor === null ? null : nextRequest(read.cursor)]).toStrictEqual([
      { lines: [], cursor: { at: t(1500), seenAt: 1, highest: t(1500), floor: NEXT_SECOND }, found: true, skipped: null, limitReached: true },
      { kind: 'since', second: NEXT_SECOND },
    ]);
  });

  it('a burst is read up to its cut line the first time', () => {
    expect(readLog(A + B + '2026-12-05T10:00:00.300000000Z {"Rule', null, true, 'since')).toStrictEqual<LogRead>({
      lines: [{ at: t(100), text: 'A' }, { at: t(200), text: 'B' }],
      cursor: cursorAt(t(200)),
      found: true,
      skipped: null,
      limitReached: true,
    });
  });

  it('the read after a skip asks from the next second', () => {
    const skip = readLog(at10('00.500', 'cursor') + '2026-12-05T10:00:00.700000000Z {"Rule', { ...cursorAt(t(500)), floor: TEN }, true, 'since');
    const request = skip.cursor === null ? null : nextRequest(skip.cursor);

    expect([request, request === null ? null : logPath('kubescape', 'node-agent-abcde', request, false)]).toStrictEqual([
      { kind: 'since', second: NEXT_SECOND },
      `${PATH}&${LIMIT}&sinceTime=2026-12-05T10%3A00%3A01Z`,
    ]);
  });

  // Nothing is seen yet at the first nanosecond of the next second, so a line written exactly then is read.
  it('the answer for the next second is read from its first line', () => {
    const text = '2026-12-05T10:00:01.000000000Z D\n2026-12-05T10:00:01.200000000Z E\n';

    expect(readLog(text, AFTER_SKIP, false, 'since')).toStrictEqual<LogRead>({
      lines: [{ at: NEXT_SECOND, text: 'D' }, { at: t(1200), text: 'E' }],
      cursor: { at: t(1200), seenAt: 1, highest: t(1200), floor: NEXT_SECOND },
      found: true,
      skipped: null,
      limitReached: false,
    });
  });

  // A floor that no read could ask below any more holds nothing back: it is left out of the cursor.
  it('drops the floor once the last line read is a second past it', () => {
    const cursor = { at: t(1500), seenAt: 1, highest: t(1500), floor: NEXT_SECOND };

    expect(readLog(at10('01.500', 'a') + at10('02.000', 'b'), cursor, false, 'since')).toStrictEqual<LogRead>({
      lines: [{ at: t(2000), text: 'b' }],
      cursor: { at: t(2000), seenAt: 1, highest: t(2000) },
      found: true,
      skipped: null,
      limitReached: false,
    });
  });
});
