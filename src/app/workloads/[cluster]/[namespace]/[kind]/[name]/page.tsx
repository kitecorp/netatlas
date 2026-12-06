import type { Metadata } from 'next';
import { KubescapeLines } from '@/components/workloads/KubescapeLines';
import { WorkloadPage, workloadAt, workloadTitle, type WorkloadRoute } from '@/components/workloads/WorkloadPage';
import { WorkloadSummary } from '@/components/workloads/WorkloadSummary';
import { waysIn } from '@/model/exposure';
import { summaryCards } from '@/model/workloads-page';
import { clusterDomainOf } from '@/server/registry';
import { serverSettings } from '@/server/settings';
import { requireSession } from '@/server/signed-in';
import { grantHint } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<WorkloadRoute> }): Promise<Metadata> {
  return workloadTitle(await params, 'summary');
}

/**
 * A workload's Summary tab: its row of the Workloads list as cards, with the loaded vulnerabilities beside the others,
 * under when they were read while Kubescape is not answering.
 * The page reads the store only; each change of the findings, of the connections or of the alerts kept renders it again.
 */
export default async function WorkloadSummaryPage({ params }: { params: Promise<WorkloadRoute> }) {
  const signedIn = await requireSession();
  const route = await params;
  const at = workloadAt(signedIn, route);
  return (
    <WorkloadPage signedIn={signedIn} cluster={route.cluster} at={at} tab="summary" alerts renderedAt={new Date().toISOString()}>
      {at.kind === 'read' ? (
        <>
          <KubescapeLines c={at.c} hints={grantHint(at.entry.config, serverSettings().mode)} />
          <WorkloadSummary cards={summaryCards(at.c, at.workload.id, waysIn(at.r, clusterDomainOf(at.entry.config)))} />
        </>
      ) : null}
    </WorkloadPage>
  );
}
