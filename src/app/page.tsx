import Link from 'next/link';
import { Frame } from '@/components/frame/Frame';
import { ClusterTable, type AddedClusters } from '@/components/overview/ClusterTable';
import { NeedsAttention } from '@/components/overview/NeedsAttention';
import { SummaryCards } from '@/components/overview/SummaryCards';
import { firstValue } from '@/model/flow';
import { matchesSearch, needsAttention, overviewRows, overviewTotals } from '@/model/overview';
import { showsAddFirst } from '@/model/sign-in';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { snapshots } from '@/server/views';

// The store changes after the build, so the page renders on every request.
export const dynamic = 'force-dynamic';

/**
 * The overview: every cluster at once. The search narrows the table; the cards and the attention list count every
 * cluster. Its findings cells and the open and vulnerable show Kubescape's results, so a findings change renders it again.
 * While netatlas reads only its own cluster, the default install, or no cluster at all, the page first asks to add one,
 * above the overview (showsAddFirst); otherwise the Clusters section links to the form, so the page always has one way
 * to it and never two.
 */
export default async function Overview({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const signedIn = await requireSession();
  const { q } = await searchParams;
  const query = firstValue(q) ?? '';
  const store = getStore(signedIn);
  const clusters = store ? snapshots(store) : [];
  const rows = overviewRows(clusters);
  const shown = new Set(clusters.filter((c) => matchesSearch(c, query)).map((c) => c.name));
  const entries = store ? [...store.clusters.values()] : [];
  const addFirst = store ? showsAddFirst(entries.map((e) => ({ inCluster: e.config.login.type === 'inCluster' }))) : false;
  // Removed and set up again on the page; a cluster the values list is changed in the values.
  const added: AddedClusters = new Map(entries.filter((e) => e.config.login.type === 'added').map((e) => [e.config.name, { setUpAgain: e.setupNote !== undefined }]));
  const renderedAt = new Date().toISOString();
  return (
    <Frame signedIn={signedIn} view="overview" title="Overview" findings search={{ value: query, placeholder: 'cluster, workload or policy' }} renderedAt={renderedAt}>
      <div className="frame-body">
        <main className="page">
          {addFirst ? (
            <div className="add-first">
              <p>Add a cluster: paste a kubeconfig for it. netatlas uses it once and keeps only its own access.</p>
              <Link className="button button-primary" href="/clusters/add">
                Add cluster
              </Link>
            </div>
          ) : null}
          <SummaryCards totals={overviewTotals(rows)} />
          <ClusterTable rows={rows.filter((r) => shown.has(r.name))} renderedAt={renderedAt} added={added} addCluster={!addFirst} query={query} />
        </main>
        <NeedsAttention items={needsAttention(rows)} />
      </div>
    </Frame>
  );
}
