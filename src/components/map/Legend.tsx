import { LocalTime } from '@/components/frame/LocalTime';
import type { LegendFindings } from '@/model/findings';
import { VULNERABLE_LEGEND } from '@/model/flow';

/** The box of an open workload, which the policy map and the traffic map both draw. */
export function OpenLegend() {
  return (
    <span className="dot-line">
      <svg aria-hidden="true" width="20" height="14" viewBox="0 0 20 14" className="legend-open">
        <rect x="1" y="1" width="18" height="12" rx="3" />
      </svg>
      open: no NetworkPolicy restricts who may call it, and no ALLOW AuthorizationPolicy selects it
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

/** What the lines and boxes on the map mean. */
export function Legend({ findings }: { findings: LegendFindings }) {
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
      <VulnerableLegend findings={findings} />
    </div>
  );
}
