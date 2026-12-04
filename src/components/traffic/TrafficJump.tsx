import { viewHref } from '@/model/menu';
import type { SpanKey } from '@/model/span';
import { TRAFFIC_MAP_PART } from '@/model/traffic-page';

/** A down arrow: the link moves further down this page. Assistive technology does not read it. */
function DownArrow() {
  return (
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="icon-stroke">
      <path d="M6 1.5 V10" />
      <path d="M2.5 6.5 L6 10 L9.5 6.5" />
    </svg>
  );
}

/** A right arrow: the link opens another page. Assistive technology does not read it. */
function RightArrow() {
  return (
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" className="icon-stroke">
      <path d="M2.5 8 H13.5 M9.5 4 L13.5 8 L9.5 12" />
    </svg>
  );
}

/**
 * The Traffic page's jump list, the page's first controls after the header, so a keyboard user can pass the map. The
 * Traffic map link is a plain in-page link, not a router link: following it moves the point the next Tab starts from
 * to the map. The Outbound link opens Outbound's own page for the same cluster and time; the map's namespaces stay
 * behind, since Outbound lists what every namespace calls.
 */
export function TrafficJump({ cluster, time }: { cluster?: string; time?: SpanKey }) {
  return (
    <nav className="jump-list" aria-labelledby="jump-list-title">
      <span className="eyebrow" id="jump-list-title">
        On this page
      </span>
      <a href={`#${TRAFFIC_MAP_PART}`}>
        <DownArrow />
        <span>
          <b>Traffic map</b> of the calls between workloads
        </span>
      </a>
      {/* The list is named for this page, and the arrow that says this link leaves it is drawn only, so a screen reader
          hears it in words, as the link's description: its name stays what people and journeys know it by. */}
      <a href={viewHref('outbound', cluster, time)} aria-describedby="jump-list-leaves">
        <RightArrow />
        <span>
          <b>Outbound</b>: what leaves {cluster ?? 'each cluster'}
        </span>
      </a>
      <span className="visually-hidden" id="jump-list-leaves">
        (opens the Outbound page)
      </span>
    </nav>
  );
}
