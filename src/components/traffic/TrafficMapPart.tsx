import type { ReactNode } from 'react';
import { TRAFFIC_MAP_PART } from '@/model/traffic-page';

/**
 * The Traffic map part of the Traffic page, the first under its jump list: a column under the part's heading, and
 * beside it, when there is one, the side panel (What stands out). Without it the column takes the width.
 */
export function TrafficMapPart({ side, children }: { side?: ReactNode; children: ReactNode }) {
  const title = `${TRAFFIC_MAP_PART}-title`;
  return (
    <section id={TRAFFIC_MAP_PART} className="part-map" aria-labelledby={title}>
      <div className="page">
        <h2 className="part-title" id={title}>
          Traffic map
        </h2>
        {children}
      </div>
      {side}
    </section>
  );
}
