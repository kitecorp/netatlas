import type { Metadata } from 'next';
import { AccessFilters } from '@/components/access/AccessFilters';
import { AccessPage, accessAt } from '@/components/access/AccessPage';
import { RuleBlock } from '@/components/access/RuleBlock';
import { FilterCount } from '@/components/frame/FilterCount';
import { accessFilter, accessTabHref, findingsView } from '@/model/access-page';
import { waysIn } from '@/model/exposure';
import { tableSentence } from '@/model/filter-count';
import { clusterDomainOf } from '@/server/registry';
import { requireSession } from '@/server/signed-in';
import { accessTitle } from '@/server/titles';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string }> }): Promise<Metadata> {
  return accessTitle('findings', (await params).cluster);
}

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
          {/* Another cluster is another page to the person, whose first draw speaks nothing, as a filter's first draw does. */}
          <FilterCount
            key={cluster}
            filterKey={JSON.stringify(filter)}
            sentence={tableSentence(view.matched, { one: 'finding', many: 'findings', by: 'these filters' }, false, view.empty ?? '')}
          />
          {view.empty === null ? null : <p className="empty">{view.empty}</p>}
          {view.blocks.map((b) => (
            <RuleBlock key={b.id} block={b} level={2} />
          ))}
        </>
      ) : null}
    </AccessPage>
  );
}
