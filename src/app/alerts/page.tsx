import { AlertsPage } from '@/components/alerts/AlertsPage';
import { Frame } from '@/components/frame/Frame';
import { alertsFilter, alertsLead, alertsView } from '@/model/alerts-page';
import { viewHref } from '@/model/menu';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { snapshots } from '@/server/views';

export const dynamic = 'force-dynamic';

/**
 * Alerts with All clusters chosen: a table can show every cluster, so the page lists the alerts of all of them with a
 * Cluster column rather than asking for one, and says each cluster's state, and what it could not read, in a banner.
 * The page reads the store only; each change of the alerts kept renders it again.
 */
export default async function AlertsIndex({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const signedIn = await requireSession();
  const filter = alertsFilter(await searchParams);
  const store = getStore(signedIn);
  const renderedAt = new Date().toISOString();
  return (
    <Frame signedIn={signedIn} view="alerts" title="Alerts" alerts renderedAt={renderedAt}>
      <main className="page">
        <AlertsPage
          view={alertsView(store ? snapshots(store) : [], filter, true)}
          lead={alertsLead(null)}
          cluster={null}
          hints={[]}
          offer={null}
          place={{ kind: 'page', action: viewHref('alerts'), filter }}
        />
      </main>
    </Frame>
  );
}
