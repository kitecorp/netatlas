import type { Metadata } from 'next';
import Link from 'next/link';
import { FilterCount } from '@/components/frame/FilterCount';
import { Frame } from '@/components/frame/Frame';
import { ClusterTable, type AddedClusters } from '@/components/overview/ClusterTable';
import { NeedsAttention } from '@/components/overview/NeedsAttention';
import { SummaryCards } from '@/components/overview/SummaryCards';
import { countSentence, searchedBy } from '@/model/filter-count';
import { firstValue } from '@/model/flow';
import { addedActions, emptyTableText, matchesSearch, needsAttention, overviewRows, overviewSearchMayMiss, overviewTotals } from '@/model/overview';
import { viewTitle } from '@/model/page-title';
import { showsAddFirst } from '@/model/sign-in';
import { requireSession } from '@/server/signed-in';
import { addedRecord } from '@/server/start';
import { getStore } from '@/server/store';
import { snapshots } from '@/server/views';

// The store changes after the build, so the page renders on every request.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: viewTitle('overview') };

/**
 * The overview: every cluster at once. The search narrows the table; the cards and the attention list count every
 * cluster. Its findings cells and the open and vulnerable show Kubescape's results, so a findings change renders it again.
 * While netatlas reads only its own cluster, the default install, or no cluster at all, the page first asks to add one,
 * above the overview (showsAddFirst); otherwise the Clusters section links to the form, so the page has one way to it
 * and never two. A person not in login.proxy.writers, whom the server refuses to add, set up again or remove a cluster,
 * gets none of these: no first screen, whose one control is the link, no link, and no actions on any row.
 */
export default async function Overview({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const signedIn = await requireSession();
  const { q } = await searchParams;
  const query = firstValue(q) ?? '';
  const store = getStore(signedIn);
  const clusters = store ? snapshots(store) : [];
  const rows = overviewRows(clusters);
  const shown = new Set(clusters.filter((c) => matchesSearch(c, query)).map((c) => c.name));
  const listed = rows.filter((r) => shown.has(r.name));
  // A cluster the search left out that netatlas could not read in full may hold the name, so none left is not "no match".
  const more = overviewSearchMayMiss(clusters, query);
  const heard = countSentence(listed.length, { one: 'cluster', many: 'clusters', by: searchedBy(query) }, more, more ? null : emptyTableText(query));
  const entries = store ? [...store.clusters.values()] : [];
  const { writes } = signedIn;
  const addFirst = writes && store ? showsAddFirst(entries.map((e) => ({ inCluster: e.config.login.type === 'inCluster' }))) : false;
  // Removed, set up again and added on the page; a cluster the values list with another login is changed in the values.
  // addedActions decides what a person may do on each row, the writers' rule too, and a row it offers nothing on gets no
  // actions, as the table expects.
  const added: AddedClusters = new Map(
    entries
      .filter((e) => e.config.login.type === 'added')
      .map((e) => [e.config.name, addedActions(addedRecord(e.config.name) !== undefined, { setupNote: e.setupNote, renewalNote: e.renewalNote }, writes)] as const)
      .filter(([, a]) => a.setUpAgain || a.addOnPage || a.remove),
  );
  const renderedAt = new Date().toISOString();
  return (
    <Frame signedIn={signedIn} view="overview" findings search={{ value: query, placeholder: 'cluster, workload or policy' }} renderedAt={renderedAt}>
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
          <SummaryCards totals={overviewTotals(rows)} rows={rows} />
          <ClusterTable rows={listed} renderedAt={renderedAt} added={added} addCluster={writes && !addFirst} query={query} />
          <FilterCount filterKey={JSON.stringify({ q: query })} sentence={heard} />
        </main>
        <NeedsAttention items={needsAttention(rows)} />
      </div>
    </Frame>
  );
}
