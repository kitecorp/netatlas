import { GrantHints } from '@/components/findings/FindingsState';
import { ClusterNote, ClusterNotRead } from '@/components/frame/ClusterNote';
import { ClusterSection } from '@/components/frame/ClusterSection';
import { FilterCount } from '@/components/frame/FilterCount';
import { SearchBox } from '@/components/frame/SearchBox';
import { NoteText, ReadAt } from '@/components/map/KubescapeSection';
import { TimeNote, TimePicker } from '@/components/traffic/TimePicker';
import { TrafficNote } from '@/components/traffic/TrafficNote';
import { outboundCannotReadLines } from '@/model/cannot-read';
import { compareText } from '@/model/classes';
import { connectionsNote, shownRecords, type ConnectionsNote } from '@/model/connections-note';
import { firstValue } from '@/model/flow';
import { clusterGraph } from '@/model/graph';
import { viewHref } from '@/model/menu';
import { observedModel } from '@/model/observed';
import { NO_DESTINATION_MATCH, noDestinationText, outboundMayMiss, outboundRows, outboundSentence, searchOutboundRows, type OutboundRow } from '@/model/outbound';
import type { Span } from '@/model/span';
import { spanAgeLine, spanView, trafficNote, type TrafficNote as TrafficNoteState } from '@/model/traffic-status';
import type { ClusterSnapshot } from '@/model/types';
import { serverSettings } from '@/server/settings';
import type { SignedIn } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { grantHint, RELEASE_VERSIONS, snapshots, type GrantHint } from '@/server/views';
import { OutboundTable } from './OutboundTable';

export interface OutboundPageProps {
  readonly signedIn: SignedIn;
  /** The cluster shown; every cluster when absent. */
  readonly cluster?: string;
  /** The page's address parameters: the search, the time, and any other, which the Time picker's links keep. */
  readonly address: Readonly<Record<string, string | string[] | undefined>>;
  readonly span: Span;
  readonly renderedAt: string;
}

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

/** One cluster's destinations and what they rest on, worked out once for its part of the page and for the count spoken. */
interface ClusterRows {
  readonly c: ClusterSnapshot;
  readonly note: TrafficNoteState;
  readonly view: ReturnType<typeof spanView> | undefined;
  readonly connections: ConnectionsNote;
  /** Every destination before the search; empty while the cluster was not read. */
  readonly all: readonly OutboundRow[];
  readonly rows: readonly OutboundRow[];
  /** Whether the count of its destinations may be short. */
  readonly more: boolean;
}

function clusterRows(c: ClusterSnapshot, query: string, span: Span): ClusterRows {
  // The source's state is the poll's whatever the time; the figures, and the age the note gives them, are the time's
  // own, and none until it has them.
  const note = trafficNote(c.name, c.traffic, span.key);
  const view = c.traffic && spanView(c.traffic, span.key);
  const connections = connectionsNote(c, RELEASE_VERSIONS);
  const more = outboundMayMiss(c, connections, note);
  if (!c.resources) return { c, note, view, connections, all: [], rows: [], more };
  const records = shownRecords(c, connections);
  const outside = records ? observedModel(c.resources, clusterGraph(c.resources), records, NONE_HIDDEN).outside : [];
  const all = outboundRows(c.resources, view?.traffic, outside);
  return { c, note, view, connections, all, rows: searchOutboundRows(all, query), more };
}

/**
 * One cluster's Outbound: why its data or figures may be old, the kinds netatlas may not read, whose absence would
 * otherwise read as none, what the Kubescape saw column rests on, then its destinations the search keeps. The Do call
 * column says the traffic note again, since it is read with the column.
 */
function ClusterPart({ part, hints, span, renderedAt }: { part: ClusterRows; hints: readonly GrantHint[]; span: Span; renderedAt: string }) {
  const { c, note, view, connections, all, rows } = part;
  if (!c.resources) return <ClusterNotRead c={c} renderedAt={renderedAt} />;
  const empty = all.length ? NO_DESTINATION_MATCH : noDestinationText(c.resources);
  return (
    <>
      <ClusterNote c={c} renderedAt={renderedAt} />
      {outboundCannotReadLines(c.resources).map((n) => (
        <p key={n} className="banner">
          {n}
        </p>
      ))}
      <KubescapeState note={connections} hints={hints} />
      <TrafficNote note={note} renderedAt={renderedAt} />
      <TimeNote note={view?.note} span={span} age={view && spanAgeLine(view.traffic, span, new Date(renderedAt))} />
      {rows.length ? (
        // Without figures no cell can say that nothing called, so the cells stay empty: the note above says
        // why, and for a cluster with no traffic source the column's header says it too.
        <OutboundTable cluster={c.name} rows={rows} measured={view?.traffic.figures !== undefined} {...(note.kind === 'none' ? { doCallNote: note.text } : {})} />
      ) : (
        empty !== undefined && <p className="empty">{empty}</p>
      )}
    </>
  );
}

/**
 * The Outbound page's body: what leaves one cluster, or every cluster in name order, each under a heading of its name
 * with its own notes. The header's title names the page, so the body has no heading of its own and each cluster's
 * heading is the next level under it. Its search (`q`) and its time (`time`) are in the address, which a link or a
 * reload keeps. The page renders again on each traffic poll, each answer for the time and each change of the
 * connections Kubescape saw.
 */
export function OutboundPage({ signedIn, cluster, address, span, renderedAt }: OutboundPageProps) {
  const query = firstValue(address.q) ?? '';
  const store = getStore(signedIn);
  const clusters = store ? snapshots(store) : [];
  const shown = cluster === undefined ? [...clusters].sort((a, b) => compareText(a.name, b.name)) : clusters.filter((c) => c.name === cluster);
  const hintsOf = (name: string) => {
    const config = store?.clusters.get(name)?.config;
    return config ? grantHint(config, serverSettings().mode) : [];
  };
  // Where no cluster shown names a Prometheus there are no figures over any time, so the page offers and names none;
  // each cluster's note says it has no traffic source.
  const timed = shown.some((c) => c.traffic !== undefined);
  const parts = shown.map((c) => clusterRows(c, query, span));
  return (
    <main className="page">
      <div className="outbound-head">
        <p className="muted outbound-lead">
          What leaves {cluster ?? 'each cluster'}: what the policies allow out{timed ? `, and what Istio measured over ${span.phrase}` : ''}.
        </p>
        {timed ? <TimePicker path={viewHref('outbound', cluster)} query={address} span={span} /> : null}
        <SearchBox value={query} placeholder="workload or destination" />
        {/* A new time can change the rows too, so it is part of the key. Another cluster is another page to the person,
            whose first draw speaks nothing, as a search's first draw does. */}
        <FilterCount key={cluster ?? ''} filterKey={JSON.stringify({ q: query, time: span.key })} sentence={outboundSentence(parts.map((p) => ({ all: p.all.length, rows: p.rows.length, more: p.more })), query)} />
      </div>
      {cluster === undefined
        ? parts.map((part) => (
            <ClusterSection key={part.c.name} cluster={part.c.name}>
              <ClusterPart part={part} hints={hintsOf(part.c.name)} span={span} renderedAt={renderedAt} />
            </ClusterSection>
          ))
        : parts.map((part) => <ClusterPart key={part.c.name} part={part} hints={hintsOf(part.c.name)} span={span} renderedAt={renderedAt} />)}
      {timed ? <p className="muted">The time chosen changes only what Istio measured. What the policies allow and what Kubescape saw do not depend on it.</p> : null}
    </main>
  );
}
