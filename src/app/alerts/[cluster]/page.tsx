import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AlertsPage } from '@/components/alerts/AlertsPage';
import { ClusterNote } from '@/components/frame/ClusterNote';
import { Frame } from '@/components/frame/Frame';
import { alertsFilter, alertsLead, alertsView, refusedOffer } from '@/model/alerts-page';
import { viewHref } from '@/model/menu';
import { serverSettings } from '@/server/settings';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { clusterViewTitle } from '@/server/titles';
import { alertsGrantHint, snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string }> }): Promise<Metadata> {
  return clusterViewTitle('alerts', (await params).cluster);
}

/**
 * What Kubescape's node agents detected in one cluster, read from their logs, filtered by the URL. The page reads the
 * store only; each change of the alerts kept renders it again. The alerts are read apart from the cluster's resources,
 * so they show before the resources are read; a workload is linked once they are.
 */
export default async function ClusterAlertsPage({ params, searchParams }: { params: Promise<{ cluster: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const filter = alertsFilter(await searchParams);
  const store = getStore(signedIn);
  const entry = store?.clusters.get(cluster);
  const c = store ? snapshotOf(store, cluster) : undefined;
  if (!entry || !c) notFound();
  const renderedAt = new Date().toISOString();
  return (
    <Frame signedIn={signedIn} view="alerts" cluster={cluster} alerts renderedAt={renderedAt}>
      <main className="page">
        <ClusterNote c={c} renderedAt={renderedAt} />
        <AlertsPage
          view={alertsView([c], filter, false)}
          lead={alertsLead(cluster)}
          cluster={cluster}
          hints={alertsGrantHint(entry.config, serverSettings().mode)}
          offer={refusedOffer(cluster, entry.config.login.type === 'added', signedIn.writes)}
          place={{ kind: 'page', action: viewHref('alerts', cluster), filter }}
        />
      </main>
    </Frame>
  );
}
