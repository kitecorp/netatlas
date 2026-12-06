import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ClusterNote, ClusterNotRead } from '@/components/frame/ClusterNote';
import { ExposureNotes } from '@/components/exposure/ExposureNotes';
import { FilterCount } from '@/components/frame/FilterCount';
import { Frame } from '@/components/frame/Frame';
import { KubescapeLines } from '@/components/workloads/KubescapeLines';
import { WorkloadsFilters } from '@/components/workloads/WorkloadsFilters';
import { WorkloadsTable } from '@/components/workloads/WorkloadsTable';
import { waysIn } from '@/model/exposure';
import { grantHintsOnce } from '@/model/exposure-page';
import { tableSentence } from '@/model/filter-count';
import { workloadsFilter, workloadsLead, workloadsView } from '@/model/workloads-page';
import { clusterDomainOf } from '@/server/registry';
import { serverSettings } from '@/server/settings';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { clusterViewTitle } from '@/server/titles';
import { grantHint, snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string }> }): Promise<Metadata> {
  return clusterViewTitle('workloads', (await params).cluster);
}

/**
 * Every workload of one cluster, with what restricts it, its ways in from outside, what Kubescape found and the calls it
 * saw, filtered by the URL.
 * The page reads the store only; each change of the findings, of the connections or of the alerts kept renders it again.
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
  const ways = c.resources ? waysIn(c.resources, clusterDomainOf(entry.config)) : null;
  const view = ways ? workloadsView(c, filter, ways) : null;
  const hints = grantHintsOnce(ways?.grant ?? false, grantHint(entry.config, serverSettings().mode));
  return (
    <Frame signedIn={signedIn} view="workloads" cluster={cluster} findings connections alerts renderedAt={renderedAt}>
      <main className="page">
        {view ? (
          <>
            <ClusterNote c={c} renderedAt={renderedAt} />
            <p className="muted findings-lead">{workloadsLead(cluster)}</p>
            <KubescapeLines c={c} hints={hints.kubescape} />
            {/* A Ways in cell reads cannot tell where a kind the ways rest on was not read; these lines say which, and how to grant it. */}
            {ways ? <ExposureNotes notes={ways.unread} hints={hints.ways} /> : null}
            <WorkloadsFilters action={base} filter={filter} namespaces={view.namespaces} />
            {/* Another cluster is another page to the person, whose first draw speaks nothing, as a filter's first draw does. */}
            <FilterCount
              key={cluster}
              filterKey={JSON.stringify(filter)}
              sentence={tableSentence(
                view.groups.reduce((n, g) => n + g.rows.length, 0),
                { one: 'workload', many: 'workloads', by: 'these filters' },
                view.more,
                view.empty,
              )}
            />
            <WorkloadsTable cluster={cluster} view={view} />
          </>
        ) : (
          <ClusterNotRead c={c} renderedAt={renderedAt} />
        )}
      </main>
    </Frame>
  );
}
