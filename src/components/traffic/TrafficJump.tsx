import { OUTBOUND_PART, TRAFFIC_MAP_PART } from '@/model/traffic-page';

/** A down arrow, beside each link's words, which assistive technology does not read. */
function DownArrow() {
  return (
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="icon-stroke">
      <path d="M6 1.5 V10" />
      <path d="M2.5 6.5 L6 10 L9.5 6.5" />
    </svg>
  );
}

/**
 * The Traffic page's jump list, the page's first controls after the header, so a keyboard user can pass the map. The
 * links are plain in-page links, not router links: following one moves the point the next Tab starts from to the part
 * it opens, so after the jump to Outbound one Tab reaches its search.
 */
export function TrafficJump({ cluster }: { cluster?: string }) {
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
      <a href={`#${OUTBOUND_PART}`}>
        <DownArrow />
        <span>
          <b>Outbound</b>: what leaves {cluster ?? 'each cluster'}
        </span>
      </a>
    </nav>
  );
}
