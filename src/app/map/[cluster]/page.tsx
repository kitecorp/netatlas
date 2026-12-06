import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ClusterNote, ClusterNotRead } from '@/components/frame/ClusterNote';
import { Frame } from '@/components/frame/Frame';
import { Drawer } from '@/components/map/Drawer';
import { InternetPanel } from '@/components/map/InternetPanel';
import { Legend } from '@/components/map/Legend';
import { LegendFold } from '@/components/map/LegendFold';
import { MapGrid } from '@/components/map/MapGrid';
import { MapToolbar } from '@/components/map/MapToolbar';
import { PolicyMap } from '@/components/map/PolicyMap';
import { MapRoom } from '@/components/map/room';
import { MapViews, ViewPane, ViewSwitch } from '@/components/map/views';
import { WorkloadPanel } from '@/components/map/WorkloadPanel';
import { cannotReadLines } from '@/model/cannot-read';
import { OUTSIDE } from '@/model/classes';
import { connectionsNote, shownRecords } from '@/model/connections-note';
import { waysIn } from '@/model/exposure';
import { lastFindings, legendFindings, panelFindings, vulnerableIds } from '@/model/findings';
import { chooseHref, firstValue, mapState, toFlow } from '@/model/flow';
import { clusterGraph, defaultHidden, mapPolicyLines, mapWarningLine, workloadDetail } from '@/model/graph';
import { DEFAULT_MAP_WIDTH, viewOf } from '@/model/layout-choices';
import { listedKinds } from '@/model/line-kinds';
import { startingView } from '@/model/map-view';
import { observedModel } from '@/model/observed';
import { internetShortList, outboundRows } from '@/model/outbound';
import { packFlow } from '@/model/pack';
import { panelWaysIn } from '@/model/panel-ways-in';
import { trafficNote } from '@/model/traffic-status';
import { layoutGroups } from '@/server/layout';
import { readLayoutChoices } from '@/server/layout-choices';
import { clusterDomainOf } from '@/server/registry';
import { serverSettings } from '@/server/settings';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { clusterViewTitle } from '@/server/titles';
import { grantHint, RELEASE_VERSIONS, snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string }> }): Promise<Metadata> {
  return clusterViewTitle('map', (await params).cluster);
}

type Params = Record<string, string | string[] | undefined>;

/** What the page asks of a person before a workload is chosen, above the map and in the drawer's empty form. */
const CHOOSE = 'Choose a workload to see what may call it and what it may call.';

/**
 * The policy map of one cluster. Its namespaces, kinds, chosen node and search live in the URL. Choosing
 * the Internet opens the short form of Outbound, which shows traffic, so only then does each
 * traffic poll render the page again. The lines Kubescape saw, their legend and the panel's section on
 * them follow the connections, so each change of those renders it again.
 */
export default async function ClusterMap({ params, searchParams }: { params: Promise<{ cluster: string }>; searchParams: Promise<Params> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const query = await searchParams;
  const store = getStore(signedIn);
  const entry = store?.clusters.get(cluster);
  const c = store ? snapshotOf(store, cluster) : undefined;
  if (!entry || !c) notFound();
  const renderedAt = new Date().toISOString();
  const frame = { view: 'map', cluster, search: { value: firstValue(query.q) ?? '', placeholder: 'workload or policy' }, renderedAt } as const;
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
  // Marked from the last findings read, as the Overview counts them, so a Kubescape that stops answering keeps the marks.
  // Every vulnerable workload, open or not: one its policies restrict both ways is still not drawn as restricted.
  const findings = lastFindings(c);
  const vulnerable = findings ? vulnerableIds(findings) : new Set<string>();
  const workloads = g.namespaces.flatMap((n) => n.workloads);
  const internet = state.selected === OUTSIDE;
  const node = state.selected === undefined ? undefined : workloads.find((w) => w.id === state.selected);
  // The model is worked out only for what shows it: the lines, a workload's panel, and the Internet node's panel, which
  // counts the destinations only Kubescape saw as Outbound lists them, whether or not the lines are on.
  const note = connectionsNote(c, RELEASE_VERSIONS);
  const records = shownRecords(c, note);
  const observed = records && (state.show.observed || node || internet) ? observedModel(c.resources, g, records, state.hidden) : undefined;
  // Worked out once here, as the Exposure page does, for the Internet's lines and for a workload's panel alike.
  const ways = waysIn(c.resources, clusterDomainOf(entry.config));
  // A cluster with a traffic source always has the Internet node, whose panel holds the short list of what leaves the cluster.
  const grouped = await layoutGroups(toFlow(g, { ...state, outside: c.traffic !== undefined, vulnerable, waysIn: ways }, observed));
  // Packed for the width the browser last wrote, so a page seen at that width is drawn as the browser draws it, before
  // any script runs; the browser packs again only for another width.
  const choices = await readLayoutChoices();
  const mapWidth = choices.mapWidth ?? DEFAULT_MAP_WIDTH;
  const flow = packFlow(grouped, mapWidth);
  // A box's link chooses its workload through the URL, keeping the namespaces, kinds and search as they are. It is the
  // query alone, which stays on this page, as the links have always been written.
  const hrefs = Object.fromEntries(flow.nodes.filter((n) => n.type === 'workload' || n.id === OUTSIDE).map((n) => [n.id, chooseHref('', query, n.id)]));
  const q = state.query.toLowerCase();
  const highlighted = q ? workloads.filter((w) => [w.name, ...w.policies.map((p) => p.name)].some((t) => t.toLowerCase().includes(q))).map((w) => w.id) : [];
  const detail = node ? workloadDetail(g, node.id, state.hidden, observed && { cluster, model: observed }) : undefined;
  const selected = internet ? OUTSIDE : node?.id;
  // The drawer names a workload only when the map draws it; any other `?w=` opens the drawer's empty form.
  const chosenNode = selected === undefined || hrefs[selected] === undefined ? undefined : flow.nodes.find((n) => n.id === selected);
  const chosen = chosenNode ? { id: chosenNode.id, name: chosenNode.label } : undefined;
  const kubescape = { note, hints: grantHint(entry.config, serverSettings().mode), unshown: observed?.unshownUnreadable ?? null };
  // The view this page opens in: the person's last pick for this cluster, else by whether its map, as chosen now, has a line.
  const start = startingView(viewOf(choices, cluster), flow.edges);
  const policyLines = mapPolicyLines(c.resources, state.hidden);
  const notes = [...cannotReadLines(c.resources), ...policyLines];
  // Where Cilium enforces no policy, or only logs what it would refuse, every line on the map overstates what is
  // refused, so the line saying so warns.
  const warning = mapWarningLine(c.resources);
  return (
    <Frame signedIn={signedIn} {...frame} traffic={internet} findings connections>
      <div className="frame-body">
        <main className="page">
          <ClusterNote c={c} renderedAt={renderedAt} />
          {notes.map((n) => (
            <p key={n} className={n === warning ? 'banner banner-warn' : 'banner'}>
              {n}
            </p>
          ))}
          <MapRoom>
            <MapViews cluster={cluster} start={start}>
              <MapToolbar
                start={<ViewSwitch />}
                counts={flow.counts}
                namespaces={all.map((name) => ({ name, shown: !state.hidden.has(name) }))}
                show={state.show}
                listed={listedKinds(g.ciliumServed)}
                end={
                  <Drawer control="Workload panel" {...(chosen ? { chosen } : {})} openAtStart={firstValue(query.w) !== undefined}>
                    {chosen && internet ? (
                      <InternetPanel
                        cluster={cluster}
                        list={internetShortList(outboundRows(c.resources, c.traffic, observed?.outside))}
                        note={trafficNote(cluster, c.traffic, '5m')}
                        measured={c.traffic?.figures !== undefined}
                        renderedAt={renderedAt}
                      />
                    ) : chosen && node && detail ? (
                      // A panel of its own for each workload, so that choosing another one moves the focus to its heading.
                      <WorkloadPanel
                        key={node.id}
                        cluster={cluster}
                        node={node}
                        detail={detail}
                        findings={panelFindings(c, node.id)}
                        waysIn={panelWaysIn(ways, c.name, node)}
                        kubescape={kubescape}
                        choices={choices}
                        observedShown={state.show.observed}
                      />
                    ) : (
                      <>
                        {/* Not a heading that takes the focus as it appears: a refresh that loses the chosen workload brings it. */}
                        <div className="drawer-head">
                          <h2 className="panel-title" id="panel-title" tabIndex={-1}>
                            Workload
                          </h2>
                        </div>
                        <div className="drawer-body">
                          <p className="empty">{CHOOSE}</p>
                        </div>
                      </>
                    )}
                  </Drawer>
                }
              />
              {/* The drawn edges cannot be reached by a screen reader, so the text form the drawer gives is named here. */}
              <p className="muted map-hint">{CHOOSE}</p>
              <ViewPane view="map">
                <PolicyMap name={`Policy map of ${cluster}`} flow={flow} grouped={grouped} packedFor={mapWidth} fit="readable" hrefs={hrefs} highlighted={highlighted} {...(selected ? { selected } : {})} />
              </ViewPane>
              <ViewPane view="grid">
                <MapGrid flow={flow} hrefs={hrefs} highlighted={highlighted} {...(selected ? { selected } : {})} />
              </ViewPane>
              <LegendFold choices={choices}>
                <Legend findings={legendFindings(c)} observed={state.show.observed ? note : null} ciliumServed={g.ciliumServed} waysIn={state.show['ways-in']} />
              </LegendFold>
            </MapViews>
          </MapRoom>
        </main>
      </div>
    </Frame>
  );
}
