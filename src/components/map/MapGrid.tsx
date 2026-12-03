import { compareText, OUTSIDE } from '@/model/classes';
import type { Flow, FlowNode } from '@/model/flow';
import { byOrder } from '@/model/graph';
import { lineCountsOf } from '@/model/line-counts';
import { NO_NAMESPACE } from '@/model/map-view';
import { WorkloadBox } from './WorkloadBox';

export interface MapGridProps {
  readonly flow: Flow;
  /** Each tile's link, a workload's or the Internet's, which opens the drawer on it. */
  readonly hrefs: Readonly<Record<string, string>>;
  readonly selected?: string;
  readonly highlighted: readonly string[];
}

interface Block {
  readonly key: string;
  readonly title: string;
  /** The count beside a namespace's title; the Internet's block has none. */
  readonly count?: number;
  readonly tiles: readonly FlowNode[];
}

const byLabel = byOrder<FlowNode>(
  (n) => n.label,
  (n) => n.id,
);

/**
 * The Grid: the map's own boxes as tiles, with no line drawn, in one block for each namespace, the namespaces by name
 * and each one's tiles by name. The blocks stand in columns at least 386 px wide, so a block holds two tiles side by
 * side, and a short block goes under another rather than leaving a hole beside it. A tile says how many of the lines
 * switched on come in and go out, which its panel lists. The Internet is a tile only while a line comes from it or goes
 * to it, since alone it says nothing. It reads the same flow as the Map, so the toolbar's counts are its tiles.
 */
export function MapGrid({ flow, hrefs, selected, highlighted }: MapGridProps) {
  const matches = new Set(highlighted);
  const namespaces = flow.nodes.filter((n) => n.type === 'namespace').sort((a, b) => compareText(a.label, b.label));
  const internet = flow.nodes.find((n) => n.id === OUTSIDE);
  const linesOf = lineCountsOf(flow.edges);
  const internetLines = linesOf(OUTSIDE);
  const internetLined = internetLines.in + internetLines.out > 0;
  const blocks: Block[] = [
    ...(internet && internetLined ? [{ key: OUTSIDE, title: internet.sub, tiles: [internet] }] : []),
    ...namespaces.map((ns) => {
      const tiles = flow.nodes.filter((n) => n.parent === ns.id).sort(byLabel);
      return { key: ns.id, title: ns.label, count: tiles.length, tiles };
    }),
  ];
  return (
    <div className="map-grid">
      {namespaces.length ? null : <p className="empty">{NO_NAMESPACE}</p>}
      {blocks.length ? (
        <div className="grid-columns">
          {blocks.map((b) => (
            <div key={b.key} className="grid-group">
              <h2 className="grid-group-title">
                {b.title}
                {b.count === undefined ? null : (
                  <>
                    {' '}
                    <span className="grid-group-count">{b.count}</span>
                  </>
                )}
              </h2>
              <ul className="grid-tiles">
                {b.tiles.map((n) => {
                  const href = hrefs[n.id];
                  return (
                    <li key={n.id}>
                      <WorkloadBox
                        id={n.id}
                        outside={n.type === 'outside'}
                        lines={linesOf(n.id)}
                        data={{ label: n.label, sub: n.sub, tone: n.tone, marks: n.marks ?? [], ...(href ? { href } : {}), selected: n.id === selected, highlighted: matches.has(n.id) }}
                      />
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
