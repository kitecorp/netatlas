import { notFound } from 'next/navigation';
import { ClusterNote, ClusterNotRead } from '@/components/frame/ClusterNote';
import { Frame } from '@/components/frame/Frame';
import { LegendFold } from '@/components/map/LegendFold';
import { Drawer } from '@/components/map/Drawer';
import { PolicyMap } from '@/components/map/PolicyMap';
import { MapRoom } from '@/components/map/room';
import { OutboundPart } from '@/components/outbound/OutboundPart';
import { StandsOut } from '@/components/traffic/StandsOut';
import { TrafficJump } from '@/components/traffic/TrafficJump';
import { TrafficLegend } from '@/components/traffic/TrafficLegend';
import { TrafficMapPart } from '@/components/traffic/TrafficMapPart';
import { TrafficNote } from '@/components/traffic/TrafficNote';
import { TrafficToolbar } from '@/components/traffic/TrafficToolbar';
import { cannotReadLines } from '@/model/cannot-read';
import { lastFindings, legendFindings, openAndVulnerableIds } from '@/model/findings';
import { firstValue, mapState, toFlow } from '@/model/flow';
import { clusterGraph, defaultHidden } from '@/model/graph';
import { readableNames } from '@/model/readable-names';
import { trafficModel } from '@/model/traffic';
import { extraFlowNodes, trafficEdges, trafficLayout, trafficNodes } from '@/model/traffic-flow';
import { trafficNote } from '@/model/traffic-status';
import { layoutFlow, withRoutes } from '@/server/layout';
import { readLayoutChoices } from '@/server/layout-choices';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

type Params = Record<string, string | string[] | undefined>;

/** The Policy map's default lines, every kind of policy, Cilium's too, whose edges the Traffic map lays out with its calls. */
const BOTH_KINDS = { networkpolicy: true, cilium: true, istio: true, observed: false } as const;

/**
 * The Traffic page of one cluster, read top to bottom: the jump list and what the page says about the cluster, once;
 * the Traffic map, the Policy map's boxes laid out with the calls of the last 24 hours as well as those measured now,
 * so that each line goes around the boxes in its way and a call that comes or goes moves no box, with What stands out
 * in a drawer over it; then Outbound, what leaves the cluster. The map's namespaces and whether it compares with the policies,
 * and Outbound's search, live in the URL; each traffic poll and each change of the connections Kubescape saw renders
 * it again.
 */
export default async function ClusterTraffic({ params, searchParams }: { params: Promise<{ cluster: string }>; searchParams: Promise<Params> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const query = await searchParams;
  const store = getStore(signedIn);
  const c = store ? snapshotOf(store, cluster) : undefined;
  if (!c) notFound();
  const renderedAt = new Date().toISOString();
  const frame = { view: 'traffic', title: 'Traffic', cluster, traffic: true, renderedAt } as const;
  if (!c.resources) {
    return (
      <Frame signedIn={signedIn} {...frame}>
        <main className="page">
          <ClusterNotRead c={c} renderedAt={renderedAt} />
        </main>
      </Frame>
    );
  }
  const g = clusterGraph(c.resources);
  const all = g.namespaces.map((n) => n.name);
  const state = mapState(query, all, defaultHidden(c.resources));
  const findings = lastFindings(c);
  const vulnerable = findings ? openAndVulnerableIds(findings) : new Set<string>();
  const flow = toFlow(g, { hidden: state.hidden, show: BOTH_KINDS, outside: c.traffic !== undefined, vulnerable });
  const m = c.traffic && trafficModel(c.resources, c.traffic);
  // The model's extra nodes (callers outside the mesh, workloads not running now) are drawn with the rest.
  const shown = m ? { ...flow, nodes: [...flow.nodes, ...extraFlowNodes(m)] } : flow;
  const compare = firstValue(query.compare) !== '0';
  // Every node drawn but the namespace boxes: the workloads by name, as What stands out names them, the
  // Internet, and the model's extra nodes by their labels. trafficNodes keeps each label, so the names are
  // read before the layout, which needs the calls.
  const workloadNames = readableNames(g.namespaces.flatMap((n) => n.workloads));
  const names = new Map(shown.nodes.filter((n) => n.type !== 'namespace').map((n) => [n.id, workloadNames.get(n.id) ?? n.label]));
  const visible = new Set(names.keys());
  // The calls of both modes and of the last 24 hours (trafficLayout), so turning Compare with policies off, or a call
  // that comes or goes on a poll, moves no box. The layout may hold a box the map does not draw now, which keeps its place.
  const laid = m ? trafficLayout(flow, m) : { flow, calls: [] };
  const placed = await layoutFlow(laid.flow, laid.calls);
  const drawn = new Set(shown.nodes.map((n) => n.id));
  const nodes = trafficNodes(placed.nodes.filter((n) => drawn.has(n.id)), g);
  const edges = m ? withRoutes(placed, trafficEdges(m, { compare, visible, names })) : [];
  const choices = await readLayoutChoices();
  return (
    <Frame signedIn={signedIn} {...frame} findings connections>
      <main className="parts">
        <div className="parts-top">
          <TrafficJump cluster={cluster} />
          {/* What the page says about the cluster is said once, above both parts. */}
          <ClusterNote c={c} renderedAt={renderedAt} />
          {/* The comparison reads the policies, so the kinds netatlas may not read are named, as on the map. */}
          {cannotReadLines(c.resources).map((n) => (
            <p key={n} className="banner">
              {n}
            </p>
          ))}
          <TrafficNote note={trafficNote(cluster, c.traffic)} renderedAt={renderedAt} />
        </div>
        <TrafficMapPart>
          <MapRoom>
            <TrafficToolbar
              namespaces={all.map((name) => ({ name, shown: !state.hidden.has(name) }))}
              compare={compare}
              end={
                m ? (
                  // Closed at the start, so it covers no part of the map on a first visit.
                  <Drawer control="What stands out" openAtStart={false}>
                    <StandsOut groups={m.standsOut} notes={m.notes} />
                  </Drawer>
                ) : undefined
              }
            />
            <PolicyMap name={`Traffic map of ${cluster}`} flow={{ ...placed, nodes, edges }} fit="width" hrefs={{}} highlighted={[]} />
            <LegendFold choices={choices}>
              <TrafficLegend compare={compare} findings={legendFindings(c)} ciliumServed={g.ciliumServed} />
            </LegendFold>
          </MapRoom>
        </TrafficMapPart>
        {/* The namespaces picked filter the map only: Outbound lists what every namespace calls outside the cluster. */}
        <OutboundPart signedIn={signedIn} cluster={cluster} query={firstValue(query.q) ?? ''} renderedAt={renderedAt} />
      </main>
    </Frame>
  );
}
