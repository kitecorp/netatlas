import type { Metadata } from 'next';
import { WaysInTab } from '@/components/workloads/WaysInTab';
import { WorkloadPage, workloadAt, workloadTitle, type WorkloadRoute } from '@/components/workloads/WorkloadPage';
import { waysIn } from '@/model/exposure';
import { waysInTab } from '@/model/exposure-page';
import { clusterDomainOf } from '@/server/registry';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<WorkloadRoute> }): Promise<Metadata> {
  return workloadTitle(await params, 'ways-in');
}

/**
 * A workload's Ways in tab: each host and path into its cluster from outside that leads to it, with the way it goes
 * through as the Exposure page names it.
 * The page reads the store only; each change of the cluster's resources renders it again.
 */
export default async function WorkloadWaysInPage({ params }: { params: Promise<WorkloadRoute> }) {
  const signedIn = await requireSession();
  const route = await params;
  const at = workloadAt(signedIn, route);
  return (
    <WorkloadPage signedIn={signedIn} cluster={route.cluster} at={at} tab="ways-in" renderedAt={new Date().toISOString()}>
      {at.kind === 'read' ? <WaysInTab name={at.workload.name} cluster={route.cluster} tab={waysInTab(waysIn(at.r, clusterDomainOf(at.entry.config)), at.workload.id, at.workload.name)} /> : null}
    </WorkloadPage>
  );
}
