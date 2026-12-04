import { notFound } from 'next/navigation';
import { FindingsFilters } from '@/components/findings/FindingsFilters';
import { FindingsState, Unread, WithoutResults } from '@/components/findings/FindingsState';
import { FindingsTable } from '@/components/findings/FindingsTable';
import { NewestScan } from '@/components/findings/NewestScan';
import { OtherResources } from '@/components/findings/OtherResources';
import { ClusterNote, ClusterNotRead } from '@/components/frame/ClusterNote';
import { Frame } from '@/components/frame/Frame';
import {
  clusterFindings,
  findingsFilter,
  findingsGroups,
  noOtherText,
  noWorkloadText,
  otherRows,
  unreadBanner,
  withoutResultsNotes,
  type ClusterFindings,
  type FindingsFilter,
} from '@/model/findings';
import { lastData } from '@/model/findings-status';
import { clusterGraph } from '@/model/graph';
import { loadedSides, type LoadedSide } from '@/model/loaded';
import { learningContainers } from '@/model/observed';
import type { ClusterResources } from '@/model/types';
import { serverSettings } from '@/server/settings';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { grantHint, snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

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

/** The findings read last, under the tabs and filters the URL chose. */
function Findings({ cluster, r, f, filter, loaded }: { cluster: string; r: ClusterResources; f: ClusterFindings; filter: FindingsFilter; loaded: ReadonlyMap<string, LoadedSide> }) {
  const base = `/findings/${encodeURIComponent(cluster)}`;
  const unread = unreadBanner(f);
  return (
    <>
      <Tabs base={base} tab={filter.tab} />
      {filter.tab === 'workloads' ? (
        <p className="muted findings-lead">Totals count each workload&apos;s own containers. The containers Istio injects are listed apart, on each workload&apos;s page.</p>
      ) : null}
      <FindingsFilters action={base} filter={filter} namespaces={f.namespaces} />
      {unread ? <Unread banner={unread} /> : null}
      {filter.tab === 'workloads' ? (
        <>
          {withoutResultsNotes(r, f).map((note) => (
            <WithoutResults key={note.side} note={note} />
          ))}
          <FindingsTable cluster={cluster} groups={findingsGroups(f, filter, loaded)} loaded={loaded} only={filter.loaded} empty={noWorkloadText(r, f.rows.length)} />
        </>
      ) : (
        <OtherResources cluster={cluster} rows={otherRows(f, filter)} empty={noOtherText(f)} />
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
      title="Findings"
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
            {f ? <Findings cluster={cluster} r={c.resources} f={f} filter={filter} loaded={loaded} /> : null}
          </>
        ) : (
          <ClusterNotRead c={c} renderedAt={renderedAt} />
        )}
      </main>
    </Frame>
  );
}
