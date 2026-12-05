import { DocLink } from '@/components/findings/FindingsState';
import { LocalTime } from '@/components/frame/LocalTime';
import type { ConnectionsNote } from '@/model/connections-note';
import type { LegendFindings } from '@/model/findings';
import {
  CANNOT_TELL_LEGEND,
  CILIUM_LEGEND,
  EXCEPT_WAYPOINT_LEGEND,
  NOT_ALL_EVALUATED_LEGEND,
  NOT_ALL_EVALUATED_MARK,
  OBSERVED_LEGEND,
  OBSERVED_LEGEND_LINK,
  openLegendText,
  PART_LEGEND,
  RESTRICTED_LEGEND,
  RESTRICTED_VULNERABLE_LEGEND,
  VULNERABLE_LEGEND,
  WAY_IN_CANNOT_TELL_LEGEND,
  WAY_IN_LEGEND,
  WAY_IN_NO_ADDRESS_LEGEND,
} from '@/model/flow';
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

/**
 * The box of an open workload, which the policy map and the traffic map both draw; `ciliumServed`: the cluster serves
 * Cilium's kinds, so the words name Cilium's policies too.
 */
export function OpenLegend({ ciliumServed }: { ciliumServed: boolean }) {
  return (
    <span className="dot-line">
      <OpenBox />
      {openLegendText(ciliumServed)}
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
 * Where the cluster serves Cilium's kinds (`ciliumServed`), the plain box can also carry the amber mark of a workload
 * some of whose calls a rule netatlas does not evaluate decides; the entry shows that mark as the box writes it.
 */
function RestrictedLegend({ ciliumServed }: { ciliumServed: boolean }) {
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
      {ciliumServed ? (
        <span className="dot-line">
          <svg aria-hidden="true" width="20" height="14" viewBox="0 0 20 14" className="legend-part">
            <rect x="1" y="1" width="18" height="12" rx="3" />
          </svg>
          <span>
            <span className="mark-sample">{NOT_ALL_EVALUATED_MARK}</span>
            {NOT_ALL_EVALUATED_LEGEND.slice(NOT_ALL_EVALUATED_MARK.length)}
          </span>
        </span>
      ) : null}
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
 * The lines of what Kubescape saw, while the Lines dropdown draws them: each mark's look and what it means, and the
 * link to why a call may be missing; above them the line the node agent's state adds, and the time they were read while
 * Kubescape does not answer. While the map can draw none, the note says why in their place, as the vulnerable mark's
 * line does.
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

/**
 * The lines from the Internet to what a way in reaches, while the Lines dropdown draws them: the solid line, the thin
 * grey one netatlas cannot tell, and why a way with no address yet draws none, which has no line to show.
 */
function WaysInLegend() {
  return (
    <>
      <span className="dot-line">
        <svg aria-hidden="true" width="28" height="8" viewBox="0 0 28 8" className="line-ways-in">
          <path d="M1 4 L27 4" />
        </svg>
        {WAY_IN_LEGEND}
      </span>
      <span className="dot-line">
        <svg aria-hidden="true" width="28" height="8" viewBox="0 0 28 8" className="line-ways-in line-cannot-tell">
          <path d="M1 4 L27 4" />
        </svg>
        {WAY_IN_CANNOT_TELL_LEGEND}
      </span>
      <span className="dot-line">{WAY_IN_NO_ADDRESS_LEGEND}</span>
    </>
  );
}

/**
 * What the lines and boxes on the map mean; `observed`, the note on the connections Kubescape saw, only while the map
 * draws them, and the lines from the Internet only while `waysIn` says the map draws them. A cluster that does not serve
 * Cilium's kinds (`ciliumServed` false) never has a Cilium line, so its legend names no Cilium word.
 */
export function Legend({ findings, observed, ciliumServed, waysIn }: { findings: LegendFindings; observed: ConnectionsNote | null; ciliumServed: boolean; waysIn: boolean }) {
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
      {ciliumServed ? (
        <>
          <span className="dot-line">
            <svg aria-hidden="true" width="28" height="8" viewBox="0 0 28 8" className="line-cilium">
              <path d="M1 4 L27 4" />
            </svg>
            {CILIUM_LEGEND}
          </span>
          {/* A line netatlas cannot tell keeps its kind's pattern, so the entry shows both a NetworkPolicy's solid line and
              Cilium's dash and dot, each thin and grey: a person matches either look on the map to this entry. */}
          <span className="dot-line">
            <svg aria-hidden="true" width="28" height="8" viewBox="0 0 28 8" className="line-networkpolicy line-cannot-tell">
              <path d="M1 4 L27 4" />
            </svg>
            <svg aria-hidden="true" width="28" height="8" viewBox="0 0 28 8" className="line-cilium line-cannot-tell">
              <path d="M1 4 L27 4" />
            </svg>
            {CANNOT_TELL_LEGEND}
          </span>
        </>
      ) : null}
      {waysIn ? <WaysInLegend /> : null}
      <OpenLegend ciliumServed={ciliumServed} />
      {/* Such a workload is open, so its box looks open; its mark says which callers its waypoint leaves out. */}
      <span className="dot-line">
        <OpenBox />
        {EXCEPT_WAYPOINT_LEGEND}
      </span>
      <VulnerableLegend findings={findings} />
      <RestrictedLegend ciliumServed={ciliumServed} />
      {observed ? <ObservedLegend note={observed} /> : null}
    </div>
  );
}
