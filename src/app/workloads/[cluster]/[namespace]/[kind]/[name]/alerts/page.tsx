import type { Metadata } from 'next';
import { AlertsPage } from '@/components/alerts/AlertsPage';
import { WorkloadPage, workloadAt, workloadTitle, type WorkloadRoute } from '@/components/workloads/WorkloadPage';
import { alertsTab, alertsTabLead, refusedOffer } from '@/model/alerts-page';
import { serverSettings } from '@/server/settings';
import { requireSession } from '@/server/signed-in';
import { alertsGrantHint } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<WorkloadRoute> }): Promise<Metadata> {
  return workloadTitle(await params, 'alerts');
}

/**
 * A workload's Alerts tab: what Kubescape's node agents detected in it, newest first, as the Alerts page shows it but
 * with no filters and no rules in force: the rules are the cluster's, and the Alerts page lists them.
 * The page reads the store only; each change of the alerts kept renders it again.
 */
export default async function WorkloadAlertsPage({ params }: { params: Promise<WorkloadRoute> }) {
  const signedIn = await requireSession();
  const route = await params;
  const at = workloadAt(signedIn, route);
  return (
    <WorkloadPage signedIn={signedIn} cluster={route.cluster} at={at} tab="alerts" alerts renderedAt={new Date().toISOString()}>
      {at.kind === 'read' ? (
        <AlertsPage
          view={alertsTab(at.c, at.workload.id)}
          lead={alertsTabLead(at.workload.namespace, at.workload.name)}
          cluster={route.cluster}
          hints={alertsGrantHint(at.entry.config, serverSettings().mode)}
          offer={refusedOffer(route.cluster, at.entry.config.login.type === 'added', signedIn.writes)}
          place={{ kind: 'tab' }}
        />
      ) : null}
    </WorkloadPage>
  );
}
