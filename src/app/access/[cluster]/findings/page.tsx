import { AccessFilters } from '@/components/access/AccessFilters';
import { AccessPage, accessAt } from '@/components/access/AccessPage';
import { RuleBlock } from '@/components/access/RuleBlock';
import { accessFilter, accessTabHref, findingsView } from '@/model/access-page';
import { waysIn } from '@/model/exposure';
import { clusterDomainOf } from '@/server/registry';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

/**
 * Access's Findings: each of Krane's rules that matched, with the subjects it names, filtered by the URL. The page reads
 * the store only; each change of the cluster's resources renders it again, and each findings change too, since a row
 * of an account shows its workloads' marks and Kubescape's record of it.
 */
export default async function AccessFindingsPage({ params, searchParams }: { params: Promise<{ cluster: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const filter = accessFilter(await searchParams);
  const at = accessAt(signedIn, cluster);
  const view = at.kind === 'read' ? findingsView(at.c, at.result, filter, waysIn(at.r, clusterDomainOf(at.entry.config))) : null;
  return (
    <AccessPage signedIn={signedIn} cluster={cluster} at={at} tab="findings" findings renderedAt={new Date().toISOString()}>
      {view ? (
        <>
          <AccessFilters action={accessTabHref(cluster, 'findings')} namespaces={view.namespaces} chosen={filter.namespaces} findings={filter} />
          {view.empty === null ? null : <p className="empty">{view.empty}</p>}
          {view.blocks.map((b) => (
            <RuleBlock key={b.id} block={b} level={2} />
          ))}
        </>
      ) : null}
    </AccessPage>
  );
}
