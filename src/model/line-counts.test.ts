import { describe, expect, it } from 'vitest';
import { toFlow } from './flow';
import { exposureResources, namespaceOf, waysIn, workloadPod } from './fixtures/exposure';
import { app, networkPolicy, withPolicies } from './fixtures/shop';
import { WEB, WEB_EXTERNAL } from './fixtures/way-in-lines';
import { clusterGraph } from './graph';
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

// The Grid's tile counts the lines the Map would draw: web's external IP draws the Internet's line to it while the Ways
// in kind is on. client may call web by web-allow, the one policy line.
it.each<[string, boolean, { in: number; out: number }]>([
  ['on', true, { in: 2, out: 0 }],
  ['off', false, { in: 1, out: 0 }],
])("counts web's line from the Internet in its tile with the ways in %s", (_case, waysInOn, expected) => {
  const r = withPolicies(
    exposureResources({ namespaces: [namespaceOf('exposure')], pods: [workloadPod('exposure', 'web'), workloadPod('exposure', 'client')] }),
    networkPolicy('exposure', 'web-allow', { podSelector: app('web'), policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: app('client') }], ports: [{ protocol: 'TCP', port: 8080 }] }] }),
  );
  const show = { networkpolicy: true, cilium: true, istio: true, observed: false, 'ways-in': waysInOn };
  const flow = toFlow(clusterGraph(r), { hidden: new Set(), show, waysIn: waysIn([WEB_EXTERNAL]) });
  expect(lineCountsOf(flow.edges)(WEB)).toStrictEqual(expected);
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
