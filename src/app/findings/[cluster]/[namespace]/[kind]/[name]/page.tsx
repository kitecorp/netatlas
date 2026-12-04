import { notFound } from 'next/navigation';
import { NewestScan } from '@/components/findings/NewestScan';
import { WorkloadFindings } from '@/components/findings/WorkloadFindings';
import { ClusterNote, ClusterNotRead } from '@/components/frame/ClusterNote';
import { Frame } from '@/components/frame/Frame';
import { clusterFindings, workloadFindingsHref } from '@/model/findings';
import { configurationSummary, controlsFromSummary } from '@/model/findings-details';
import { lastData } from '@/model/findings-status';
import { firstValue } from '@/model/flow';
import { clusterGraph, openText } from '@/model/graph';
import { detailsOf, workloadDetails } from '@/server/findings-details';
import { serverSettings } from '@/server/settings';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { grantHint, snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

type Params = Record<string, string | string[] | undefined>;
type Route = { cluster: string; namespace: string; kind: string; name: string };

/**
 * One workload's findings: its containers with their images' lists, and its failed controls. The page reads the
 * store, then asks Kubescape for the lists and the full scan this workload's results name; each findings
 * change renders it again.
 */
export default async function WorkloadFindingsPage({ params, searchParams }: { params: Promise<Route>; searchParams: Promise<Params> }) {
  const signedIn = await requireSession();
  const { cluster, namespace, kind, name } = await params;
  const fixedOnly = firstValue((await searchParams).fixed) === '1';
  const store = getStore(signedIn);
  const entry = store?.clusters.get(cluster);
  const c = store ? snapshotOf(store, cluster) : undefined;
  if (!entry || !c) notFound();
  const renderedAt = new Date().toISOString();
  if (!c.resources) {
    return (
      <Frame signedIn={signedIn} view="findings" title="Findings" cluster={cluster} findings renderedAt={renderedAt}>
        <main className="page">
          <ClusterNotRead c={c} renderedAt={renderedAt} />
        </main>
      </Frame>
    );
  }
  const g = clusterGraph(c.resources);
  const workload = g.namespaces.flatMap((n) => n.workloads).find((w) => w.namespace === namespace && w.kind === kind && w.name === name);
  if (!workload) notFound();
  const last = lastData(entry.findings);
  const f = last ? clusterFindings(c.resources, last.data) : null;
  const row = f?.rows.find((r) => r.id === workload.id) ?? null;
  // The reader is registered with the cluster's sources when the cluster starts, so a cluster in the store has one.
  const { manifests, scan } = await workloadDetails(detailsOf(signedIn, cluster), entry.findings, row);
  const scanRef = row?.controls.kind === 'counts' ? row.configuration : null;
  const summary = last && scanRef && scan?.kind === 'not-stored' ? configurationSummary(last.data, scanRef) : undefined;
  return (
    <Frame
      signedIn={signedIn}
      view="findings"
      title="Findings"
      cluster={cluster}
      findings
      picker={f?.newestScan ? <NewestScan at={f.newestScan} live={entry.findings.state === 'read'} /> : undefined}
      renderedAt={renderedAt}
    >
      <main className="page">
        <ClusterNote c={c} renderedAt={renderedAt} />
        <WorkloadFindings
          cluster={cluster}
          workload={workload}
          openText={openText(workload, g.ciliumServed)}
          findings={entry.findings}
          hints={grantHint(entry.config, serverSettings().mode)}
          row={row}
          manifests={manifests}
          scan={scan}
          summary={summary ? controlsFromSummary(summary) : []}
          fixedOnly={fixedOnly}
          base={workloadFindingsHref(cluster, workload)}
        />
      </main>
    </Frame>
  );
}
