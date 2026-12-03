import { describe, expect, it } from 'vitest';
import { lineCounts, lineCountsOf, tileLinesName, tileLinesText } from './line-counts';

describe('lineCounts', () => {
  const edges = [
    { source: 'a', target: 'c' },
    { source: 'b', target: 'c' },
    { source: 'c', target: 'd' },
    { source: 'c', target: 'e' },
  ];

  it('counts the lines that come into a tile and the lines that leave it', () => {
    expect([lineCounts(edges, 'c'), lineCounts(edges, 'd'), lineCounts(edges, 'z')]).toStrictEqual([
      { in: 2, out: 2 },
      { in: 1, out: 0 },
      { in: 0, out: 0 },
    ]);
  });
});

describe('lineCountsOf', () => {
  const edges = [
    { source: 'a', target: 'c' },
    { source: 'b', target: 'c' },
    { source: 'c', target: 'd' },
    { source: 'c', target: 'e' },
  ];

  it('reads the lines of each tile from edges counted once, and none for a workload no line names', () => {
    const linesOf = lineCountsOf(edges);
    expect([linesOf('c'), linesOf('d'), linesOf('z')]).toStrictEqual([
      { in: 2, out: 2 },
      { in: 1, out: 0 },
      { in: 0, out: 0 },
    ]);
  });

  it('counts a line from a workload to itself once in and once out', () => {
    expect(lineCountsOf([{ source: 'x', target: 'x' }])('x')).toStrictEqual({ in: 1, out: 1 });
  });

  it('reads no lines for any workload when there is no edge', () => {
    const linesOf = lineCountsOf([]);
    expect([linesOf('a'), linesOf('b')]).toStrictEqual([
      { in: 0, out: 0 },
      { in: 0, out: 0 },
    ]);
  });

  // Both are public and the Grid uses one while other callers use the other, so they must never drift apart.
  it('agrees with the count of a single workload for every workload of the edges', () => {
    const linesOf = lineCountsOf(edges);
    const ids = ['a', 'b', 'c', 'd', 'e'];
    expect(ids.map((id) => [linesOf(id), lineCounts(edges, id)])).toStrictEqual([
      [{ in: 0, out: 1 }, { in: 0, out: 1 }],
      [{ in: 0, out: 1 }, { in: 0, out: 1 }],
      [{ in: 2, out: 2 }, { in: 2, out: 2 }],
      [{ in: 1, out: 0 }, { in: 1, out: 0 }],
      [{ in: 1, out: 0 }, { in: 1, out: 0 }],
    ]);
  });
});

describe("a tile's lines", () => {
  // A tile with no line says nothing of lines, so that a cluster with none shows no row of zeros.
  it('are written as lines in and out, and not at all when there is none', () => {
    expect([tileLinesText({ in: 2, out: 2 }), tileLinesText({ in: 1, out: 0 }), tileLinesText({ in: 0, out: 0 })]).toStrictEqual(['2 in · 2 out', '1 in · 0 out', undefined]);
  });

  it("are spoken in the tile's name with one line or several", () => {
    expect(tileLinesName({ in: 1, out: 2 })).toBe(', 1 line in, 2 lines out');
  });
});
