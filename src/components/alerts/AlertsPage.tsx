import { FilterCount } from '@/components/frame/FilterCount';
import { LocalTime } from '@/components/frame/LocalTime';
import { EMPTY_UNREAD, NO_MATCH, type AlertsFilter, type AlertsView, type refusedOffer } from '@/model/alerts-page';
import { tableSentence, type FilterNoun } from '@/model/filter-count';
import type { GrantHint } from '@/server/views';
import { AlertsFilters } from './AlertsFilters';
import { AlertsState } from './AlertsState';
import { AlertsTable } from './AlertsTable';
import { NewNotes } from './NewNotes';
import { RefusedGrant } from './RefusedGrant';
import { RulesFold } from './RulesFold';

export interface AlertsPageProps {
  readonly view: AlertsView;
  readonly lead: string;
  /**
   * The cluster shown, which a state names; null with every cluster, whose view is always the table: there each
   * cluster's state is a banner of its own.
   */
  readonly cluster: string | null;
  readonly hints: readonly GrantHint[];
  readonly offer: ReturnType<typeof refusedOffer>;
  /**
   * The Alerts page, with its line about the read, its filters sent to `action` and its fold of rules; or a workload's
   * Alerts tab, which shows the workload's alerts alone, with none of these.
   */
  readonly place: { readonly kind: 'page'; readonly action: string; readonly filter: AlertsFilter } | { readonly kind: 'tab' };
}

/**
 * What netatlas could not read, and what it kept, each on its own line; what it could not read in the warning colour.
 * Then the region that says each note a live refresh adds. Both places that draw the notes draw them at the same place
 * among their siblings, so the region stays the same node when the page moves between a state and the table. Another
 * cluster is another page to the person, so its region starts again, as the filter's does.
 */
function Banners({ banners, cluster, names }: { banners: AlertsView['banners']; cluster: string | null; names: string | null }) {
  return (
    <>
      {banners.map((b, i) => (
        // Nothing makes two banners' words differ, so their place keys them too.
        <p key={`${i} ${b.text}`} id={b.id === names ? REFUSAL_NOTE : undefined} className={b.warn ? 'banner banner-warn' : 'banner'}>
          {b.text}
        </p>
      ))}
      <NewNotes key={cluster ?? ''} notes={banners} />
    </>
  );
}

const ALERTS: FilterNoun = { one: 'alert', many: 'alerts', by: 'these filters' };

/** The refusal note, which names the commands that grant the log again when they come under the notes. */
const REFUSAL_NOTE = 'alerts-refusal-note';

/**
 * What a screen reader hears once the filters leave the table's rows, `or more` while something may hide an alert of the
 * 24 hours counted. With no row left the table's own words are spoken, except the time of an empty read: the browser
 * writes it in its own zone, which the server does not know, and no alert matches either way.
 */
const filterSentence = (view: AlertsView): string => tableSentence(view.rows.length, ALERTS, view.more, view.empty?.kind === 'unread' ? EMPTY_UNREAD : NO_MATCH);

/**
 * The body of the Alerts page and of a workload's Alerts tab, in the approved order: the lead, then the state while the
 * cluster keeps no alert, or the line about the read, what could not be read, the filters, the table and the rules in
 * force.
 */
export function AlertsPage({ view, lead, cluster, hints, offer, place }: AlertsPageProps) {
  const leadLine = <p className="muted findings-lead">{lead}</p>;
  if (view.state.kind !== 'table' && cluster !== null) {
    return (
      <>
        {leadLine}
        <AlertsState kind={view.state.kind} cluster={cluster} hints={hints} offer={offer} />
        <Banners banners={view.banners} cluster={cluster} names={null} />
      </>
    );
  }
  return (
    <>
      {leadLine}
      {place.kind === 'page' && view.line ? (
        <p className="muted findings-lead">
          {view.line.before}
          {/* The last read is kept while the node agents cannot be listed, which can last days, so another day says its day. */}
          <LocalTime iso={view.line.at} day />
          {view.line.after}
        </p>
      ) : null}
      {/* refused is only ever true on a page of one cluster, so one note carries the id. */}
      <Banners banners={view.banners} cluster={cluster} names={view.refused && cluster !== null ? `refused:${cluster}` : null} />
      {/* With alerts kept the refused state is a note, so its commands come under the notes, after the region, in a
          section the note names, as the state box's heading names them there. The section is a column with the page's own
          gap and no padding, border or ground, so its parts stand exactly where they stood. */}
      {view.refused ? (
        <section className="refusal-commands" aria-labelledby={REFUSAL_NOTE}>
          <RefusedGrant hints={hints} offer={offer} />
        </section>
      ) : null}
      {place.kind === 'page' ? <AlertsFilters action={place.action} filter={place.filter} options={view.options} /> : null}
      {/* Another cluster is another page to the person, whose first draw speaks nothing, as a filter's first draw does. */}
      {place.kind === 'page' ? <FilterCount key={cluster ?? ''} filterKey={JSON.stringify(place.filter)} sentence={filterSentence(view)} /> : null}
      <AlertsTable view={view} />
      {place.kind === 'page' && view.fold ? <RulesFold fold={view.fold} clusters={view.clusters} /> : null}
    </>
  );
}
