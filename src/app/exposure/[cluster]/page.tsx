import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ExposureFilters } from '@/components/exposure/ExposureFilters';
import { ExposureNotes } from '@/components/exposure/ExposureNotes';
import { ExposureTable } from '@/components/exposure/ExposureTable';
import { ClusterNote, ClusterNotRead } from '@/components/frame/ClusterNote';
import { FilterCount } from '@/components/frame/FilterCount';
import { Frame } from '@/components/frame/Frame';
import { KubescapeLines } from '@/components/workloads/KubescapeLines';
import { waysIn } from '@/model/exposure';
import { exposureFilter, exposureLead, exposureView, grantHintsOnce, kindsSummary } from '@/model/exposure-page';
import { tableSentence } from '@/model/filter-count';
import { viewHref } from '@/model/menu';
import { clusterDomainOf } from '@/server/registry';
import { serverSettings } from '@/server/settings';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { clusterViewTitle } from '@/server/titles';
import { grantHint, snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string }> }): Promise<Metadata> {
  return clusterViewTitle('exposure', (await params).cluster);
}

/**
 * Every way into one cluster from outside it, with the workloads behind each, filtered by the URL. The page reads the
 * store only; each change of the cluster's resources renders it again, and each findings change too, since the Marks
 * cells show the vulnerabilities of the workloads behind a way.
 */
export default async function ClusterExposurePage({ params, searchParams }: { params: Promise<{ cluster: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const filter = exposureFilter(await searchParams);
  const store = getStore(signedIn);
  const entry = store?.clusters.get(cluster);
  const c = store ? snapshotOf(store, cluster) : undefined;
  if (!entry || !c) notFound();
  const renderedAt = new Date().toISOString();
  const view = c.resources ? exposureView(c, waysIn(c.resources, clusterDomainOf(entry.config)), filter) : null;
  const hints = grantHintsOnce(view?.grant ?? false, grantHint(entry.config, serverSettings().mode));
  return (
    <Frame signedIn={signedIn} view="exposure" cluster={cluster} findings renderedAt={renderedAt}>
      <main className="page">
        {view ? (
          <>
            <ClusterNote c={c} renderedAt={renderedAt} />
            <p className="muted findings-lead">{exposureLead(cluster)}</p>
            <ExposureNotes notes={view.notes} hints={hints.ways} />
            {/* The Marks cells are the Workloads list's own, so they come with the same lines on how old Kubescape's read is. */}
            <KubescapeLines c={c} hints={hints.kubescape} connections={false} />
            <ExposureFilters action={viewHref('exposure', cluster)} filter={filter} namespaces={view.namespaces} kindsLabel={kindsSummary(filter.kinds)} />
            {/* Another cluster is another page to the person, whose first draw speaks nothing, as a filter's first draw does. */}
            <FilterCount
              key={cluster}
              filterKey={JSON.stringify(filter)}
              sentence={tableSentence(
                view.groups.reduce((n, g) => n + g.rows.length, 0),
                { one: 'way in', many: 'ways in', by: 'these filters' },
                view.more,
                view.empty ?? '',
              )}
            />
            <ExposureTable cluster={cluster} view={view} />
          </>
        ) : (
          <ClusterNotRead c={c} renderedAt={renderedAt} />
        )}
      </main>
    </Frame>
  );
}
