import type { FlowEdge } from './flow';
import { count } from './format';

/** How many of the lines drawn come into a tile and leave it. */
export interface TileLines {
  readonly in: number;
  readonly out: number;
}

type Ends = readonly Pick<FlowEdge, 'source' | 'target'>[];

const NO_LINES: TileLines = { in: 0, out: 0 };

/**
 * The lines into and out of each workload, over the edges the map draws, so over the kinds of line switched on: the Grid
 * draws no line, and its tile says how many the Map would draw. The edges are counted once, and each tile then reads
 * its own, since the Grid draws every tile on each refresh.
 */
export function lineCountsOf(edges: Ends): (id: string) => TileLines {
  const counts = new Map<string, { in: number; out: number }>();
  const of = (id: string) => {
    const seen = counts.get(id);
    if (seen) return seen;
    const fresh = { in: 0, out: 0 };
    counts.set(id, fresh);
    return fresh;
  };
  for (const e of edges) {
    of(e.target).in += 1;
    of(e.source).out += 1;
  }
  return (id) => counts.get(id) ?? NO_LINES;
}

/** The lines into and out of one workload. */
export function lineCounts(edges: Ends, id: string): TileLines {
  return lineCountsOf(edges)(id);
}

/** What a tile shows of its lines; nothing for a tile with none, so a cluster with no line shows no row of zeros. */
export function tileLinesText(l: TileLines): string | undefined {
  return l.in || l.out ? `${l.in} in · ${l.out} out` : undefined;
}

/** The same in words, added to the tile's accessible name, after its name and its marks. */
export function tileLinesName(l: TileLines): string {
  return `, ${count(l.in, 'line', 'lines')} in, ${count(l.out, 'line', 'lines')} out`;
}
