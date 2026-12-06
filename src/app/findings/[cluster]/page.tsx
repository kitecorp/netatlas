import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FindingsFilters } from '@/components/findings/FindingsFilters';
import { FindingsState, Unread, WithoutResults } from '@/components/findings/FindingsState';
import { FindingsTable } from '@/components/findings/FindingsTable';
import { NewestScan } from '@/components/findings/NewestScan';
import { OtherResources } from '@/components/findings/OtherResources';
import { ClusterNote, ClusterNotRead } from '@/components/frame/ClusterNote';
import { FilterCount } from '@/components/frame/FilterCount';
import { Frame } from '@/components/frame/Frame';
import { tableSentence, type FilterNoun } from '@/model/filter-count';
import {
  clusterFindings,
  findingsFilter,
  findingsGroups,
  findingsMore,
  noOtherText,
  noWorkloadText,
  otherRows,
  unreadBanner,
  withoutResultsNotes,
  type ClusterFindings,
  type FindingsFilter,
} from '@/model/findings';
import { lastData, type FindingsSnapshot } from '@/model/findings-status';
import { clusterGraph } from '@/model/graph';
import { loadedSides, type LoadedSide } from '@/model/loaded';
import { learningContainers } from '@/model/observed';
import { findingsTitle } from '@/model/page-title';
import type { ClusterResources } from '@/model/types';
import { serverSettings } from '@/server/settings';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { knownClusterTitle } from '@/server/titles';
import { grantHint, snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params, searchParams }: { params: Promise<{ cluster: string }>; searchParams: Promise<Params> }): Promise<Metadata> {
  const { cluster } = await params;
  return knownClusterTitle(cluster, findingsTitle(findingsFilter(await searchParams).tab, cluster));
}

type Params = Record<string, string | string[] | undefined>;

/** The tabs are links, so each is a URL of its own and works without scripts. */
function Tabs({ base, tab }: { base: string; tab: FindingsFilter['tab'] }) {
  return (
    <nav aria-label="What the findings are about" className="tabs">
      <a className="tab" href={base} aria-current={tab === 'workloads' ? 'page' : undefined}>
        Workloads
      </a>
      <a className="tab" href={`${base}?tab=other`} aria-current={tab === 'other' ? 'page' : undefined}>
        Other resources
      </a>
    </nav>
  );
}

const WORKLOADS: FilterNoun = { one: 'workload', many: 'workloads', by: 'these filters' };
const RESOURCES: FilterNoun = { one: 'resource', many: 'resources', by: 'these filters' };

/** The findings read last, under the tabs and filters the URL chose. */
function Findings({
  cluster,
  r,
  f,
  snapshot,
  filter,
  loaded,
}: {
  cluster: string;
  r: ClusterResources;
  f: ClusterFindings;
  snapshot: FindingsSnapshot;
  filter: FindingsFilter;
  loaded: ReadonlyMap<string, LoadedSide>;
}) {
  const base = `/findings/${encodeURIComponent(cluster)}`;
  const unread = unreadBanner(f);
  const groups = filter.tab === 'workloads' ? findingsGroups(f, filter, loaded) : [];
  const other = filter.tab === 'other' ? otherRows(f, filter) : [];
  const more = findingsMore(snapshot, f);
  // The rows counted are the workloads or resources, never the namespaces' group rows.
  const sentence =
    filter.tab === 'workloads'
      ? tableSentence(groups.reduce((n, g) => n + g.rows.length, 0), WORKLOADS, more, noWorkloadText(r, f.rows.length))
      : tableSentence(other.length, RESOURCES, more, noOtherText(f));
  return (
    <>
      <Tabs base={base} tab={filter.tab} />
      {filter.tab === 'workloads' ? (
        <p className="muted findings-lead">Totals count each workload&apos;s own containers. The containers Istio injects are listed apart, on each workload&apos;s page.</p>
      ) : null}
      <FindingsFilters action={base} filter={filter} namespaces={f.namespaces} />
      {/* The tabs are links, so another tab is a new page, whose region starts empty and speaks nothing; only a filter
          changes the key within one page. */}
      <FilterCount key={cluster} filterKey={JSON.stringify(filter)} sentence={sentence} />
      {unread ? <Unread banner={unread} /> : null}
      {filter.tab === 'workloads' ? (
        <>
          {withoutResultsNotes(r, f).map((note) => (
            <WithoutResults key={note.side} note={note} />
          ))}
          <FindingsTable cluster={cluster} groups={groups} loaded={loaded} only={filter.loaded} empty={noWorkloadText(r, f.rows.length)} />
        </>
      ) : (
        <OtherResources cluster={cluster} rows={other} empty={noOtherText(f)} />
      )}
    </>
  );
}

/**
 * One cluster's findings: its workloads with their vulnerabilities and failed controls, or the results about
 * other resources, filtered by the URL. The page reads the store only; each findings change renders it again.
 */
export default async function ClusterFindingsPage({ params, searchParams }: { params: Promise<{ cluster: string }>; searchParams: Promise<Params> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const filter = findingsFilter(await searchParams);
  const store = getStore(signedIn);
  const entry = store?.clusters.get(cluster);
  const c = store ? snapshotOf(store, cluster) : undefined;
  if (!entry || !c) notFound();
  const renderedAt = new Date().toISOString();
  const last = lastData(entry.findings);
  const f = last && c.resources ? clusterFindings(c.resources, last.data) : null;
  // Whether a container's loaded counts may still come depends on its record, so the connections read last decide it.
  const loaded = f && c.resources ? loadedSides(f, learningContainers(c.resources, clusterGraph(c.resources), lastData(entry.connections)?.data)) : new Map<string, LoadedSide>();
  return (
    <Frame
      signedIn={signedIn}
      view="findings"
      cluster={cluster}
      findings
      connections
      picker={f?.newestScan ? <NewestScan at={f.newestScan} live={entry.findings.state === 'read'} /> : undefined}
      renderedAt={renderedAt}
    >
      <main className="page">
        {c.resources ? (
          <>
            <ClusterNote c={c} renderedAt={renderedAt} />
            <FindingsState findings={entry.findings} hints={grantHint(entry.config, serverSettings().mode)} />
            {f ? <Findings cluster={cluster} r={c.resources} f={f} snapshot={entry.findings} filter={filter} loaded={loaded} /> : null}
          </>
        ) : (
          <ClusterNotRead c={c} renderedAt={renderedAt} />
        )}
      </main>
    </Frame>
  );
}
