import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ClusterNote, ClusterNotRead } from '@/components/frame/ClusterNote';
import { Frame } from '@/components/frame/Frame';
import { LegendFold } from '@/components/map/LegendFold';
import { Drawer } from '@/components/map/Drawer';
import { PolicyMap } from '@/components/map/PolicyMap';
import { MapRoom } from '@/components/map/room';
import { StandsOut } from '@/components/traffic/StandsOut';
import { TrafficJump } from '@/components/traffic/TrafficJump';
import { TrafficLegend } from '@/components/traffic/TrafficLegend';
import { TrafficMapPart } from '@/components/traffic/TrafficMapPart';
import { TrafficNote } from '@/components/traffic/TrafficNote';
import { TimeNote, TimePicker } from '@/components/traffic/TimePicker';
import { TrafficChoice } from '@/components/traffic/TrafficChoice';
import { TrafficToolbar } from '@/components/traffic/TrafficToolbar';
import { cannotReadLines } from '@/model/cannot-read';
import { alikeColumns, alikeWords } from '@/model/alike';
import { lastFindings, legendFindings, openAndVulnerableIds } from '@/model/findings';
import { addressWith, chooseHref, firstValue, mapState, toFlow } from '@/model/flow';
import { workloadText } from '@/model/format';
import { clusterGraph, defaultHidden } from '@/model/graph';
import { DEFAULT_MAP_WIDTH } from '@/model/layout-choices';
import { readableNames } from '@/model/readable-names';
import { viewHref } from '@/model/menu';
import { spanOf } from '@/model/span';
import { trafficModel } from '@/model/traffic';
import { extraFlowNodes, trafficEdges, trafficLayout, trafficNodes } from '@/model/traffic-flow';
import { focusLine, focusOn } from '@/model/traffic-focus';
import { spanAgeLine, spanView, trafficNote } from '@/model/traffic-status';
import { foldedSets, layoutFlow, linesOfChosen, withRoutes } from '@/server/layout';
import { readLayoutChoices } from '@/server/layout-choices';
import { requireSession } from '@/server/signed-in';
import { askSpan } from '@/server/spans';
import { getStore } from '@/server/store';
import { clusterViewTitle } from '@/server/titles';
import { snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string }> }): Promise<Metadata> {
  return clusterViewTitle('traffic', (await params).cluster);
}

type Params = Record<string, string | string[] | undefined>;

/**
 * The Policy map's default lines, every kind of policy, Cilium's too, whose edges the Traffic map lays out with its calls.
 * It draws no line from the Internet to what a way in reaches, and passes no ways in.
 */
const BOTH_KINDS = { networkpolicy: true, cilium: true, istio: true, observed: false, 'ways-in': false } as const;

/** The address parameter that names the workload chosen on the map (mapState reads it as `selected`). */
const CHOSEN_PARAM = 'w';

/** The time the poll reads, which a page shows with no time in its address. */
const POLLED = spanOf(undefined);

/**
 * The Traffic page of one cluster, read top to bottom: the jump list and what the page says about the cluster, once;
 * the Traffic map, the Policy map's boxes laid out with the calls of the last 24 hours as well as those measured now,
 * so that each line goes around the boxes in its way and a call that comes or goes moves no box, with What stands out
 * in a drawer over it. What leaves the cluster is on the Outbound page, which the jump list opens. The map's namespaces
 * and whether it compares with the policies live in the URL; each traffic poll and each change of the findings, whose
 * marks the boxes carry, renders it again. It shows nothing of the connections Kubescape saw, so their changes do not.
 */
export default async function ClusterTraffic({ params, searchParams }: { params: Promise<{ cluster: string }>; searchParams: Promise<Params> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const query = await searchParams;
  const store = getStore(signedIn);
  const c = store ? snapshotOf(store, cluster) : undefined;
  if (!c) notFound();
  const renderedAt = new Date().toISOString();
  const span = spanOf(query.time);
  const frame = { view: 'traffic', cluster, time: span.key, traffic: true, renderedAt } as const;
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
  // Only asks: the answer reaches the page as a traffic change, which renders it again.
  if (store) askSpan(store, cluster, span.key);
  const timed = c.traffic && spanView(c.traffic, span.key);
  // The polled figures, which the layout always reads, so that choosing another time moves no box.
  const polled = c.traffic && trafficModel(c.resources, c.traffic, POLLED);
  // The model of the time shown. A time with no figures of its own has none, so no line claims 5 minutes as that time.
  const m = span.key === POLLED.key ? polled : timed && trafficModel(c.resources, timed.traffic, span);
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
  // The time shown adds its own calls, which only a time longer than 24 hours can have, so only it can move a box.
  const models = [...new Set([polled, m])].filter((x) => x !== undefined);
  const laid = models.length ? trafficLayout(flow, models) : { flow, calls: [] };
  // The map starts with its names readable, so a row holds as many boxes as the map's width shows at that size; the
  // browser writes the width it drew the map at and, when it is not the one laid out for here, asks for the page again.
  const choices = await readLayoutChoices();
  const rowsFor = choices.mapWidth ?? DEFAULT_MAP_WIDTH;
  const columns = alikeColumns(rowsFor);
  const placed = await layoutFlow(laid.flow, laid.calls, columns);
  // The calls of the sets the layout folded are drawn as one line from each block, on the route the layout gave it.
  const sets = foldedSets(laid.flow, laid.calls, columns);
  // Each member's box says which row it is one of, as the outline around the row is drawn only.
  const alike = Object.fromEntries(sets.flatMap((s) => s.members.map((id) => [id, alikeWords(id, sets)])));
  const drawn = new Set(shown.nodes.map((n) => n.id));
  const nodes = trafficNodes(placed.nodes.filter((n) => drawn.has(n.id)), g);
  const bundled = m ? trafficEdges(m, { compare, visible, names, span, sets }) : [];
  // A chosen member of a block keeps its own lines, with its own figures, in place of its block's; they are worked out
  // only then, since every other render draws the block's.
  const member = state.selected !== undefined && sets.some((s) => s.members.includes(state.selected ?? ''));
  const own = m && member ? trafficEdges(m, { compare, visible, names, span }) : bundled;
  const focus = focusOn(state.selected, nodes, bundled, own);
  const chosen = focus ? state.selected : undefined;
  const edges = focus && chosen ? linesOfChosen(placed, focus.edges, chosen, sets) : withRoutes(placed, bundled);
  const path = viewHref('traffic', cluster);
  // A press on a box chooses it, and a press on the chosen box shows every call again.
  const hrefs = Object.fromEntries(nodes.filter((n) => n.type !== 'namespace').map((n) => [n.id, n.id === chosen ? addressWith(path, query, CHOSEN_PARAM, undefined) : chooseHref(path, query, n.id)]));
  const workload = g.namespaces.flatMap((n) => n.workloads).find((w) => w.id === chosen);
  const line = focus && chosen ? focusLine(c.resources, workload ? workloadText(workload.namespace, workload.name) : (names.get(chosen) ?? chosen), focus, span, m !== undefined) : undefined;
  return (
    <Frame signedIn={signedIn} {...frame} findings>
      <main className="parts">
        <div className="parts-top">
          <TrafficJump cluster={cluster} time={span.key} />
          {/* What the page says about the cluster is said once, above the map. */}
          <ClusterNote c={c} renderedAt={renderedAt} />
          {/* The comparison reads the policies, so the kinds netatlas may not read are named, as on the map. */}
          {cannotReadLines(c.resources).map((n) => (
            <p key={n} className="banner">
              {n}
            </p>
          ))}
          <TrafficNote note={trafficNote(cluster, c.traffic, span.key)} renderedAt={renderedAt} />
          {/* With the page's other notes, above the map, so its coming and going changes no part of the map's room. */}
          {timed ? <TimeNote note={timed.note} span={span} age={spanAgeLine(timed.traffic, span, new Date(renderedAt))} /> : null}
        </div>
        <TrafficMapPart>
          <MapRoom>
            <TrafficToolbar
              namespaces={all.map((name) => ({ name, shown: !state.hidden.has(name) }))}
              compare={compare}
              // A cluster that names no Prometheus has no figures over any time, and no workload to choose by its calls.
              {...(c.traffic
                ? {
                    phrase: span.phrase,
                    time: <TimePicker path={path} query={query} span={span} />,
                    choice: <TrafficChoice {...(chosen ? { chosen } : {})} {...(line ? { line } : {})} />,
                  }
                : {})}
              end={
                m ? (
                  // Closed at the start, so it covers no part of the map on a first visit.
                  <Drawer control="What stands out" openAtStart={false}>
                    <StandsOut groups={m.standsOut} notes={m.notes} />
                  </Drawer>
                ) : undefined
              }
            />
            <PolicyMap
              name={`Traffic map of ${cluster}`}
              flow={{ ...placed, nodes, edges }}
              fit="readable"
              rowsFor={rowsFor}
              alike={alike}
              hrefs={hrefs}
              highlighted={[]}
              opensDrawer={false}
              {...(focus && chosen ? { choice: { chosen, ties: Object.fromEntries(focus.ties), faded: [...focus.faded] } } : {})}
            />
            <LegendFold choices={choices}>
              <TrafficLegend compare={compare} findings={legendFindings(c)} ciliumServed={g.ciliumServed} rows={(placed.blocks?.length ?? 0) > 0} />
            </LegendFold>
          </MapRoom>
        </TrafficMapPart>
      </main>
    </Frame>
  );
}

