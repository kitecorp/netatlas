import { describe, expect, it } from 'vitest';
import { LINE } from './fixtures/node-agent-lines';
import { kubeletTime, type LogCursor, type LogRead, logPath, readLog, sinceTimeOf } from './node-agent-log';

const A = '2026-12-05T10:00:00.100000000Z A\n';
const B = '2026-12-05T10:00:00.200000000Z B\n';
const C = '2026-12-05T10:00:00.300000000Z C\n';
/** A line that one read cannot hold: it fills the whole answer, so the answer ends inside it. */
const LONG = '2026-12-05T10:00:00.100000000Z xxxxx';
/** The first nanosecond of 10:00:01, where a read goes on after a second it could not hold. */
const NEXT_SECOND = 1796464801000000000n;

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

// The API server passes the time on to the kubelet in whole seconds, so a read starts at the second of the last line.
it('asks for the lines since the second of the last line read, in UTC', () => {
  expect(sinceTimeOf(1796464800123456789n)).toBe('2026-12-05T10:00:00Z');
});

describe('a read of the log', () => {
  it.each<[string, string, LogCursor | null, boolean, LogRead]>([
    [
      'the first read takes every whole line',
      A + B,
      null,
      false,
      { lines: ['A', 'B'], cursor: { at: 1796464800200000000n, seenAt: 1 }, skipped: 0, firstAt: '2026-12-05T10:00:00.100Z', whole: 2 },
    ],
    // The kubelet returns every line not before the time asked for, so the line the last read ended on comes again.
    [
      'a later read leaves out the line it read before',
      A + B + C,
      { at: 1796464800200000000n, seenAt: 1 },
      false,
      { lines: ['C'], cursor: { at: 1796464800300000000n, seenAt: 1 }, skipped: 0, firstAt: '2026-12-05T10:00:00.100Z', whole: 3 },
    ],
    [
      'of two lines at one time, a later read leaves out only the one it read before',
      B + '2026-12-05T10:00:00.200000000Z B2\n',
      { at: 1796464800200000000n, seenAt: 1 },
      false,
      { lines: ['B2'], cursor: { at: 1796464800200000000n, seenAt: 2 }, skipped: 0, firstAt: '2026-12-05T10:00:00.200Z', whole: 2 },
    ],
    // The answer stopped at the limit inside a line: the next read starts at the last whole line and gets the cut one whole.
    [
      'a last line cut at the limit is not read',
      A + '2026-12-05T10:00:00.200000000Z {"Rule',
      null,
      true,
      { lines: ['A'], cursor: { at: 1796464800100000000n, seenAt: 1 }, skipped: 0, firstAt: '2026-12-05T10:00:00.100Z', whole: 1 },
    ],
    // Below the limit the line is still being written: the next read gets it whole.
    [
      'a single line the node agent is still writing is left for the next read',
      LONG,
      null,
      false,
      { lines: [], cursor: null, skipped: 0, firstAt: null, whole: 0 },
    ],
    [
      'a line with no time before it is passed over',
      'no prefix here\n' + A,
      null,
      false,
      { lines: ['A'], cursor: { at: 1796464800100000000n, seenAt: 1 }, skipped: 0, firstAt: '2026-12-05T10:00:00.100Z', whole: 2 },
    ],
    ['an empty answer keeps the cursor', '', { at: 5n, seenAt: 2 }, false, { lines: [], cursor: { at: 5n, seenAt: 2 }, skipped: 0, firstAt: null, whole: 0 }],
  ])('%s', (_case, text, cursor, limitReached, expected) => {
    expect(readLog(text, cursor, limitReached)).toStrictEqual(expected);
  });
});

// The kubelet cannot start a read inside a second: asked for a second again, it answers the same lines again. So an
// answer at the limit with no whole line that is new can only be passed by going on to the next second, leaving the rest
// of the second it could not hold unread, and counting that skip.
describe('a read that cannot hold what one second wrote goes on to the next second', () => {
  it.each<[string, string, LogCursor | null, LogRead]>([
    [
      'a single line longer than the limit is skipped',
      LONG,
      null,
      { lines: [], cursor: { at: NEXT_SECOND, seenAt: 0 }, skipped: 1, firstAt: null, whole: 0 },
    ],
    // What the kubelet answers to the second of a line passed before: the same line, cut the same way.
    [
      'the same long line answered again for a cursor at it is skipped',
      LONG,
      { at: 1796464800100000000n, seenAt: 1 },
      { lines: [], cursor: { at: NEXT_SECOND, seenAt: 0 }, skipped: 1, firstAt: null, whole: 0 },
    ],
    // A burst: the first read took the whole lines before the cut, and the read after gets the same answer again.
    [
      'a burst answered again with nothing new before its cut line is skipped',
      A + B + '2026-12-05T10:00:00.300000000Z {"Rule',
      { at: 1796464800200000000n, seenAt: 1 },
      { lines: [], cursor: { at: NEXT_SECOND, seenAt: 0 }, skipped: 1, firstAt: '2026-12-05T10:00:00.100Z', whole: 2 },
    ],
    [
      'a burst whose cut line is at the time of the last line read is skipped',
      A + B + '2026-12-05T10:00:00.200000000Z {"Rule',
      { at: 1796464800200000000n, seenAt: 1 },
      { lines: [], cursor: { at: NEXT_SECOND, seenAt: 0 }, skipped: 1, firstAt: '2026-12-05T10:00:00.100Z', whole: 2 },
    ],
    [
      'an answer at the limit that ends on a whole line, every line read before, is skipped',
      A + B,
      { at: 1796464800200000000n, seenAt: 1 },
      { lines: [], cursor: { at: NEXT_SECOND, seenAt: 0 }, skipped: 1, firstAt: '2026-12-05T10:00:00.100Z', whole: 2 },
    ],
    // The cursor is later than the cut line, so the next second is the one after the cursor's.
    [
      'a cut line older than the last line read goes on from the second after the last line read',
      '2026-12-05T10:00:00.800000000Z F\n2026-12-05T10:00:00.900000000Z {"Rule',
      { at: 1796464801500000000n, seenAt: 1 },
      { lines: [], cursor: { at: 1796464802000000000n, seenAt: 0 }, skipped: 1, firstAt: '2026-12-05T10:00:00.800Z', whole: 1 },
    ],
    [
      'a cut line in a later second than the last line read goes on from the second after the cut line',
      B + '2026-12-05T10:00:01.500000000Z {"Rule',
      { at: 1796464800200000000n, seenAt: 1 },
      { lines: [], cursor: { at: 1796464802000000000n, seenAt: 0 }, skipped: 1, firstAt: '2026-12-05T10:00:00.200Z', whole: 1 },
    ],
  ])('%s', (_case, text, cursor, expected) => {
    expect(readLog(text, cursor, true)).toStrictEqual(expected);
  });

  it('a burst is read up to its cut line the first time', () => {
    expect(readLog(A + B + '2026-12-05T10:00:00.300000000Z {"Rule', null, true)).toStrictEqual({
      lines: ['A', 'B'],
      cursor: { at: 1796464800200000000n, seenAt: 1 },
      skipped: 0,
      firstAt: '2026-12-05T10:00:00.100Z',
      whole: 2,
    });
  });

  it('the read after a skip asks from the next second', () => {
    const skip = readLog(LONG, null, true);

    expect(logPath('kubescape', 'node-agent-abcde', skip.cursor)).toBe(
      '/api/v1/namespaces/kubescape/pods/node-agent-abcde/log?container=node-agent&timestamps=true&limitBytes=4194304&sinceTime=2026-12-05T10%3A00%3A01Z',
    );
  });

  // Nothing is seen yet at the first nanosecond of the next second, so a line written exactly then is read.
  it('the answer for the next second is read from its first line', () => {
    const text = '2026-12-05T10:00:01.000000000Z D\n2026-12-05T10:00:01.200000000Z E\n';

    expect(readLog(text, { at: NEXT_SECOND, seenAt: 0 }, false)).toStrictEqual({
      lines: ['D', 'E'],
      cursor: { at: 1796464801200000000n, seenAt: 1 },
      skipped: 0,
      firstAt: '2026-12-05T10:00:01.000Z',
      whole: 2,
    });
  });
});

// A first read takes the last 1000 lines, which can be seconds of a busy log: how many whole lines it held, and the time
// of the first, say how far back it reached.
describe('what a read says of its first line and of how many whole lines it held', () => {
  it.each<[string, string, boolean, { firstAt: string | null; whole: number }]>([
    [
      'three lines, an alert among them, from the first one to the millisecond',
      `2026-12-05T10:00:00.123456789Z ${LINE.zap}\n2026-12-05T10:00:00.200000000Z ${LINE.r0001}\n2026-12-05T10:00:00.300000000Z ${LINE.text}\n`,
      false,
      { firstAt: '2026-12-05T10:00:00.123Z', whole: 3 },
    ],
    ['no line', '', false, { firstAt: null, whole: 0 }],
    ['one cut line alone', LONG, true, { firstAt: null, whole: 0 }],
  ])('%s', (_case, text, limitReached, expected) => {
    const { firstAt, whole } = readLog(text, null, limitReached);

    expect({ firstAt, whole }).toStrictEqual(expected);
  });
});

describe('the path of a read of a node agent pod', () => {
  it('takes the last 1000 lines on the first read', () => {
    expect(logPath('kubescape', 'node-agent-abcde', null)).toBe(
      '/api/v1/namespaces/kubescape/pods/node-agent-abcde/log?container=node-agent&timestamps=true&limitBytes=4194304&tailLines=1000',
    );
  });

  it('asks from the second of the last line read after that', () => {
    expect(logPath('kubescape', 'node-agent-abcde', { at: 1796464800123456789n, seenAt: 1 })).toBe(
      '/api/v1/namespaces/kubescape/pods/node-agent-abcde/log?container=node-agent&timestamps=true&limitBytes=4194304&sinceTime=2026-12-05T10%3A00%3A00Z',
    );
  });

  // A name read from the cluster stays inside its own segment of the path.
  it('encodes the namespace and the pod', () => {
    expect(logPath('a/b', 'p?q', null)).toBe('/api/v1/namespaces/a%2Fb/pods/p%3Fq/log?container=node-agent&timestamps=true&limitBytes=4194304&tailLines=1000');
  });
});
