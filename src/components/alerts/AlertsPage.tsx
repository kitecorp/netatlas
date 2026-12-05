import { LocalTime } from '@/components/frame/LocalTime';
import type { AlertsFilter, AlertsView, refusedOffer } from '@/model/alerts-page';
import type { GrantHint } from '@/server/views';
import { AlertsFilters } from './AlertsFilters';
import { AlertsState } from './AlertsState';
import { AlertsTable } from './AlertsTable';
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

/** What netatlas could not read, and what it kept, each on its own line; what it could not read in the warning colour. */
function Banners({ banners }: { banners: AlertsView['banners'] }) {
  return banners.map((b, i) => (
    // Nothing makes two banners' words differ, so their place keys them too.
    <p key={`${i} ${b.text}`} className={b.warn ? 'banner banner-warn' : 'banner'}>
      {b.text}
    </p>
  ));
}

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
        <Banners banners={view.banners} />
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
      <Banners banners={view.banners} />
      {place.kind === 'page' ? <AlertsFilters action={place.action} filter={place.filter} options={view.options} /> : null}
      <AlertsTable view={view} />
      {place.kind === 'page' && view.fold ? <RulesFold fold={view.fold} clusters={view.clusters} /> : null}
    </>
  );
}
