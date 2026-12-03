import { DocLink } from '@/components/findings/FindingsState';
import { LocalTime } from '@/components/frame/LocalTime';
import type { ConnectionsNote } from '@/model/connections-note';
import type { LegendFindings } from '@/model/findings';
import { EXCEPT_WAYPOINT_LEGEND, OBSERVED_LEGEND, OBSERVED_LEGEND_LINK, PART_LEGEND, RESTRICTED_LEGEND, RESTRICTED_VULNERABLE_LEGEND, VULNERABLE_LEGEND } from '@/model/flow';
import { CONNECTIONS_PAGE } from '@/model/help-links';
import { NoteText, ReadAt } from './KubescapeSection';

/** The look of an open workload's box. */
function OpenBox() {
  return (
    <svg aria-hidden="true" width="20" height="14" viewBox="0 0 20 14" className="legend-open">
      <rect x="1" y="1" width="18" height="12" rx="3" />
    </svg>
  );
}

/** The box of an open workload, which the policy map and the traffic map both draw. */
export function OpenLegend() {
  return (
    <span className="dot-line">
      <OpenBox />
      open: no NetworkPolicy or ALLOW AuthorizationPolicy restricts who may call it
    </span>
  );
}

/**
 * The mark of an open workload with a critical or high vulnerability in its own containers, which both maps
 * draw, as `legendFindings` says it: what it means, with the time of the findings it comes from while Kubescape
 * does not answer, or, while no workload can carry it, why.
 */
export function VulnerableLegend({ findings }: { findings: LegendFindings }) {
  if (findings.kind === 'none') return <span className="dot-line">{findings.text}</span>;
  return (
    <>
      <span className="dot-line">
        <svg aria-hidden="true" width="20" height="14" viewBox="0 0 20 14" className="legend-vulnerable">
          <circle cx="10" cy="7" r="4" />
        </svg>
        {VULNERABLE_LEGEND}
      </span>
      {findings.kind === 'old' ? (
        <span className="dot-line">
          <span>
            {findings.text} <LocalTime iso={findings.readAt} />.
          </span>
        </span>
      ) : null}
    </>
  );
}

/**
 * The Policy map's restricted states, after the open ones: the green box of a workload restricted both ways, the plain
 * box of one restricted in part, whose amber words or panel say the rest (some such boxes have no amber words), and
 * the red dot of one restricted but vulnerable. The Traffic map draws none of them, so only this legend has them.
 */
function RestrictedLegend() {
  return (
    <>
      <span className="dot-line">
        <svg aria-hidden="true" width="20" height="14" viewBox="0 0 20 14" className="legend-restricted">
          <rect x="1" y="1" width="18" height="12" rx="3" />
        </svg>
        {RESTRICTED_LEGEND}
      </span>
      <span className="dot-line">
        <svg aria-hidden="true" width="20" height="14" viewBox="0 0 20 14" className="legend-part">
          <rect x="1" y="1" width="18" height="12" rx="3" />
        </svg>
        {PART_LEGEND}
      </span>
      <span className="dot-line">
        <svg aria-hidden="true" width="20" height="14" viewBox="0 0 20 14" className="legend-vulnerable">
          <circle cx="10" cy="7" r="4" />
        </svg>
        {RESTRICTED_VULNERABLE_LEGEND}
      </span>
    </>
  );
}

/**
 * The lines of what Kubescape saw, as the toggle draws them: each mark's look and what it means, and the link to why a
 * call may be missing; above them the line the node agent's state adds, and the time they were read while Kubescape
 * does not answer. While the map can draw none, the note says why in their place, as the vulnerable mark's line does.
 */
function ObservedLegend({ note }: { note: ConnectionsNote }) {
  if (note.kind === 'none') {
    return (
      <span className="dot-line">
        <NoteText note={note} />
      </span>
    );
  }
  return (
    <>
      {note.above ? <span className="dot-line">{note.above}</span> : null}
      {note.readAt ? (
        <span className="dot-line">
          <ReadAt iso={note.readAt} />
        </span>
      ) : null}
      {OBSERVED_LEGEND.map(({ mark, text }) => (
        <span key={mark} className="dot-line">
          <svg aria-hidden="true" width="28" height="8" viewBox="0 0 28 8" className={`line-observed line-observed-${mark}`}>
            <path d="M1 4 L27 4" />
          </svg>
          {text}
        </span>
      ))}
      <DocLink href={CONNECTIONS_PAGE}>{OBSERVED_LEGEND_LINK}</DocLink>
    </>
  );
}

/** What the lines and boxes on the map mean; `observed`, the note on the connections Kubescape saw, only while the map draws them. */
export function Legend({ findings, observed }: { findings: LegendFindings; observed: ConnectionsNote | null }) {
  return (
    <div className="map-legend">
      <span className="dot-line">
        <svg aria-hidden="true" width="28" height="8" viewBox="0 0 28 8" className="line-networkpolicy">
          <path d="M1 4 L27 4" />
        </svg>
        a NetworkPolicy allows it
      </span>
      <span className="dot-line">
        <svg aria-hidden="true" width="28" height="8" viewBox="0 0 28 8" className="line-istio">
          <path d="M1 4 L27 4" />
        </svg>
        an Istio AuthorizationPolicy allows it
      </span>
      <OpenLegend />
      {/* Such a workload is open, so its box looks open; its mark says which callers its waypoint leaves out. */}
      <span className="dot-line">
        <OpenBox />
        {EXCEPT_WAYPOINT_LEGEND}
      </span>
      <VulnerableLegend findings={findings} />
      <RestrictedLegend />
      {observed ? <ObservedLegend note={observed} /> : null}
    </div>
  );
}
