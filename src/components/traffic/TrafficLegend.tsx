import { OpenLegend, VulnerableLegend } from '@/components/map/Legend';
import type { LegendFindings } from '@/model/findings';
import { ALIKE_LEGEND, TRAFFIC_LEGEND } from '@/model/traffic-flow';
import { TRAFFIC_LOOK, type EdgeLook } from './look';

function Line({ look, text }: { look: EdgeLook; text: string }) {
  return (
    <span className="dot-line">
      <svg aria-hidden="true" width="28" height="8" viewBox="0 0 28 8" className="line-traffic">
        <path d="M1 4 L27 4" style={{ stroke: look.line, ...(look.dash ? { strokeDasharray: look.dash } : {}) }} />
      </svg>
      {text}
    </span>
  );
}

/**
 * What the traffic edges mean, one line per mark with the comparison on and one look for every edge with it off; the
 * dashed outline around a row of alike workloads, while the map draws one (`rows`); then the open workload's box and
 * the open and vulnerable mark, or why no workload carries it. The open box's words name Cilium's policies only where
 * the cluster serves Cilium's kinds (`ciliumServed`).
 */
export function TrafficLegend({ compare, findings, ciliumServed, rows }: { compare: boolean; findings: LegendFindings; ciliumServed: boolean; rows: boolean }) {
  return (
    <div className="map-legend">
      {compare ? TRAFFIC_LEGEND.map((l) => <Line key={l.mark} look={TRAFFIC_LOOK[l.mark]} text={l.text} />) : <Line look={TRAFFIC_LOOK.seen} text="traffic seen" />}
      {rows ? (
        <span className="dot-line">
          <svg aria-hidden="true" width="20" height="14" viewBox="0 0 20 14" className="legend-rows">
            <rect x="1" y="1" width="18" height="12" rx="3" />
          </svg>
          {ALIKE_LEGEND}
        </span>
      ) : null}
      <OpenLegend ciliumServed={ciliumServed} />
      <VulnerableLegend findings={findings} />
    </div>
  );
}
