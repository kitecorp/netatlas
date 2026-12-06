import type { Metadata } from 'next';
import { AccessState } from '@/components/access/AccessState';
import { accessHints } from '@/components/access/AccessPage';
import { RuleBlock } from '@/components/access/RuleBlock';
import { WorkloadPage, workloadAt, workloadTitle, type WorkloadRoute } from '@/components/workloads/WorkloadPage';
import { accessTab, keptInPartLine } from '@/model/access-page';
import { waysIn } from '@/model/exposure';
import { accessRules } from '@/server/krane-rules';
import { clusterDomainOf } from '@/server/registry';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<WorkloadRoute> }): Promise<Metadata> {
  return workloadTitle(await params, 'access');
}

/**
 * A workload's Access tab: the accounts its pods run as, then each of Krane's rules that names one of them or a group
 * such an account belongs to, with those rows alone. The page reads the store only; each change of the cluster's
 * resources renders it again, and each findings change too, since a row shows its workloads' marks and Kubescape's
 * record of the account.
 */
export default async function WorkloadAccessPage({ params }: { params: Promise<WorkloadRoute> }) {
  const signedIn = await requireSession();
  const route = await params;
  const at = workloadAt(signedIn, route);
  const tab = at.kind === 'read' ? accessTab(at.c, accessRules(), at.workload.id, waysIn(at.r, clusterDomainOf(at.entry.config))) : null;
  const keptInPart = tab?.state.kind === 'read' ? keptInPartLine(tab.state.result) : null;
  return (
    <WorkloadPage signedIn={signedIn} cluster={route.cluster} at={at} tab="access" renderedAt={new Date().toISOString()}>
      {at.kind === 'read' && tab ? (
        <>
          {tab.lead === '' ? null : <p className="findings-lead">{tab.lead}</p>}
          {tab.state.kind === 'refused' ? <AccessState lines={tab.state.lines} {...accessHints(signedIn, route.cluster, at.entry)} /> : null}
          {keptInPart === null ? null : <p className="muted findings-lead">{keptInPart}</p>}
          {tab.blocks.map((b) => (
            <RuleBlock key={b.id} block={b} level={3} />
          ))}
          {tab.empty === null ? null : <p className="empty">{tab.empty}</p>}
        </>
      ) : null}
    </WorkloadPage>
  );
}
