import { GrantHints } from '@/components/findings/FindingsState';
import { ClusterNote, ClusterNotRead } from '@/components/frame/ClusterNote';
import { ClusterSection } from '@/components/frame/ClusterSection';
import { SearchBox } from '@/components/frame/SearchBox';
import { NoteText, ReadAt } from '@/components/map/KubescapeSection';
import { TrafficNote } from '@/components/traffic/TrafficNote';
import { outboundCannotReadLines } from '@/model/cannot-read';
import { compareText } from '@/model/classes';
import { connectionsNote, shownRecords, type ConnectionsNote } from '@/model/connections-note';
import { clusterGraph } from '@/model/graph';
import { observedModel } from '@/model/observed';
import { noDestinationText, outboundRows, searchOutboundRows } from '@/model/outbound';
import { OUTBOUND_PART } from '@/model/traffic-page';
import { trafficNote } from '@/model/traffic-status';
import type { ClusterSnapshot } from '@/model/types';
import { serverSettings } from '@/server/settings';
import type { SignedIn } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { grantHint, RELEASE_VERSIONS, snapshots, type GrantHint } from '@/server/views';
import { OutboundTable } from './OutboundTable';

/** No namespace is hidden here: what a workload called outside does not depend on what the map shows. */
const NONE_HIDDEN: ReadonlySet<string> = new Set();

/**
 * What the Kubescape saw column rests on, above the table: the cluster's note in place of the records, with how to
 * grant the read rules where it asks for them; else the line the node agent's state adds and, while Kubescape does not
 * answer, when the records shown were read. Nothing while the records are read and the node agent runs everywhere.
 */
function KubescapeState({ note, hints }: { note: ConnectionsNote; hints: readonly GrantHint[] }) {
  if (note.kind === 'none') {
    return (
      <>
        <p className="banner panel-note-line">
          <NoteText note={note} />
        </p>
        {note.grant ? <GrantHints hints={hints} /> : null}
      </>
    );
  }
  return (
    <>
      {note.above ? <p className="banner banner-warn">{note.above}</p> : null}
      {note.readAt ? (
        <p className="banner">
          <ReadAt iso={note.readAt} />
        </p>
      ) : null}
    </>
  );
}

/**
 * One cluster's Outbound: why its data or figures may be old, the kinds netatlas may not read, whose absence would
 * otherwise read as none, what the Kubescape saw column rests on, then its destinations the search keeps. A page that
 * shows one cluster says the three notes once above all its parts, so it leaves them out here (`notes`); the Do call
 * column's own note stays, since it is read with the column.
 */
function ClusterPart({ c, hints, query, notes, renderedAt }: { c: ClusterSnapshot; hints: readonly GrantHint[]; query: string; notes: boolean; renderedAt: string }) {
  if (!c.resources) return <ClusterNotRead c={c} renderedAt={renderedAt} />;
  const note = trafficNote(c.name, c.traffic);
  const connections = connectionsNote(c, RELEASE_VERSIONS);
  const records = shownRecords(c, connections);
  const outside = records ? observedModel(c.resources, clusterGraph(c.resources), records, NONE_HIDDEN).outside : [];
  const all = outboundRows(c.resources, c.traffic, outside);
  const rows = searchOutboundRows(all, query);
  const empty = all.length ? 'No destination matches the search.' : noDestinationText(c.resources);
  return (
    <>
      {notes ? (
        <>
          <ClusterNote c={c} renderedAt={renderedAt} />
          {outboundCannotReadLines(c.resources).map((n) => (
            <p key={n} className="banner">
              {n}
            </p>
          ))}
        </>
      ) : null}
      <KubescapeState note={connections} hints={hints} />
      {notes ? <TrafficNote note={note} renderedAt={renderedAt} /> : null}
      {rows.length ? (
        // Without figures no cell can say that nothing called, so the cells stay empty: the note above says
        // why, and for a cluster with no traffic source the column's header says it too.
        <OutboundTable cluster={c.name} rows={rows} measured={c.traffic?.figures !== undefined} {...(note.kind === 'none' ? { doCallNote: note.text } : {})} />
      ) : (
        empty !== undefined && <p className="empty">{empty}</p>
      )}
    </>
  );
}

/**
 * Outbound, the last part of the Traffic page: what leaves one cluster, or every cluster in name order, each under a
 * heading of its name with its own notes. Its search is the URL's `q`, so it sits in this part, the only one it filters.
 * The page renders again on each traffic poll and each change of the connections Kubescape saw.
 */
export function OutboundPart({ signedIn, cluster, query, renderedAt }: { signedIn: SignedIn; cluster?: string; query: string; renderedAt: string }) {
  const store = getStore(signedIn);
  const clusters = store ? snapshots(store) : [];
  const shown = cluster === undefined ? [...clusters].sort((a, b) => compareText(a.name, b.name)) : clusters.filter((c) => c.name === cluster);
  const hintsOf = (name: string) => {
    const config = store?.clusters.get(name)?.config;
    return config ? grantHint(config, serverSettings().mode) : [];
  };
  const title = `${OUTBOUND_PART}-title`;
  return (
    <section id={OUTBOUND_PART} className="part part-outbound" aria-labelledby={title}>
      <h2 className="part-title" id={title}>
        Outbound
      </h2>
      {/* The search is the part's first control, so one Tab after the jump to this part reaches it. */}
      <div className="outbound-head">
        <p className="muted outbound-lead">What leaves {cluster ?? 'each cluster'}: what the policies allow out, and what Istio measured over the last 5 minutes.</p>
        <SearchBox value={query} placeholder="workload or destination" />
      </div>
      {cluster === undefined
        ? shown.map((c) => (
            <ClusterSection key={c.name} cluster={c.name} level={3}>
              <ClusterPart c={c} hints={hintsOf(c.name)} query={query} notes renderedAt={renderedAt} />
            </ClusterSection>
          ))
        : shown.map((c) => <ClusterPart key={c.name} c={c} hints={hintsOf(c.name)} query={query} notes={false} renderedAt={renderedAt} />)}
    </section>
  );
}
