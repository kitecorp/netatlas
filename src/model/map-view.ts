import type { FlowEdge } from './flow';
import type { MapView } from './layout-choices';

/** What a map with no namespace drawn says, in the Map and in the Grid alike, so that neither is an empty box. */
export const NO_NAMESPACE = 'No namespace is shown. Open Namespaces to show one.';

/**
 * The view a cluster's map opens in: the one the person last picked for it, else the Map where its map has a line to
 * draw and the Grid where it has none, since a map of boxes alone is read more densely as tiles. It is chosen as the
 * page opens and does not follow the lines afterwards, so the view never changes under the person. The lines from the
 * Internet to what a way in reaches do not count: a map opens in the view it opened in before they were drawn.
 */
export function startingView(remembered: MapView | undefined, edges: readonly FlowEdge[]): MapView {
  return remembered ?? (edges.some((e) => e.kind !== 'ways-in') ? 'map' : 'grid');
}
