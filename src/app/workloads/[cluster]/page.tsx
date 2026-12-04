import { notFound } from 'next/navigation';
import { ClusterNote, ClusterNotRead } from '@/components/frame/ClusterNote';
import { Frame } from '@/components/frame/Frame';
import { KubescapeLines } from '@/components/workloads/KubescapeLines';
import { WorkloadsFilters } from '@/components/workloads/WorkloadsFilters';
import { WorkloadsTable } from '@/components/workloads/WorkloadsTable';
import { workloadsFilter, workloadsLead, workloadsView } from '@/model/workloads-page';
import { serverSettings } from '@/server/settings';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { grantHint, snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

/**
 * Every workload of one cluster, with what restricts it, what Kubescape found and the calls it saw, filtered by the URL.
 * The page reads the store only; each change of the findings or of the connections renders it again.
 */
export default async function ClusterWorkloadsPage({ params, searchParams }: { params: Promise<{ cluster: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const filter = workloadsFilter(await searchParams);
  const store = getStore(signedIn);
  const entry = store?.clusters.get(cluster);
  const c = store ? snapshotOf(store, cluster) : undefined;
  if (!entry || !c) notFound();
  const renderedAt = new Date().toISOString();
  const base = `/workloads/${encodeURIComponent(cluster)}`;
  const view = c.resources ? workloadsView(c, filter) : null;
  return (
    <Frame signedIn={signedIn} view="workloads" title="Workloads" cluster={cluster} findings connections renderedAt={renderedAt}>
      <main className="page">
        {view ? (
          <>
            <ClusterNote c={c} renderedAt={renderedAt} />
            <p className="muted findings-lead">{workloadsLead(cluster)}</p>
            <KubescapeLines c={c} hints={grantHint(entry.config, serverSettings().mode)} />
            <WorkloadsFilters action={base} filter={filter} namespaces={view.namespaces} />
            <WorkloadsTable cluster={cluster} view={view} />
          </>
        ) : (
          <ClusterNotRead c={c} renderedAt={renderedAt} />
        )}
      </main>
    </Frame>
  );
}
