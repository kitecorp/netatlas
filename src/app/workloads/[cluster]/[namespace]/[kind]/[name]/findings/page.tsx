import type { Metadata } from 'next';
import { NewestScan } from '@/components/findings/NewestScan';
import { WorkloadFindings } from '@/components/findings/WorkloadFindings';
import { WorkloadPage, workloadAt, workloadTitle, type WorkloadRoute } from '@/components/workloads/WorkloadPage';
import { clusterFindings } from '@/model/findings';
import { configurationSummary, controlsFromSummary } from '@/model/findings-details';
import { lastData } from '@/model/findings-status';
import { firstValue } from '@/model/flow';
import { learningContainers } from '@/model/observed';
import { workloadHref } from '@/model/workloads-page';
import { detailsOf, workloadDetails } from '@/server/findings-details';
import { serverSettings } from '@/server/settings';
import { requireSession } from '@/server/signed-in';
import { grantHint } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<WorkloadRoute> }): Promise<Metadata> {
  return workloadTitle(await params, 'findings');
}

type Params = Record<string, string | string[] | undefined>;

/**
 * A workload's Findings tab: its containers with their images' lists, of every package or of the loaded ones, and its
 * failed controls. The page reads the store, then asks Kubescape for the lists and the full scan this workload's
 * results name; each change of the findings or of the connections renders it again.
 */
export default async function WorkloadFindingsPage({ params, searchParams }: { params: Promise<WorkloadRoute>; searchParams: Promise<Params> }) {
  const signedIn = await requireSession();
  const route = await params;
  const address = await searchParams;
  const fixedOnly = firstValue(address.fixed) === '1';
  const loadedOnly = firstValue(address.loaded) === '1';
  const at = workloadAt(signedIn, route);
  const renderedAt = new Date().toISOString();
  if (at.kind === 'not-read') return <WorkloadPage signedIn={signedIn} cluster={route.cluster} at={at} tab="findings" renderedAt={renderedAt} />;
  const { entry, r, g, workload } = at;
  const last = lastData(entry.findings);
  const f = last ? clusterFindings(r, last.data) : null;
  const row = f?.rows.find((x) => x.id === workload.id) ?? null;
  // Whether a container's loaded counts may still come depends on its record, so the connections read last decide it.
  const learning = learningContainers(r, g, lastData(entry.connections)?.data).get(workload.id) ?? new Set<string>();
  // The reader is registered with the cluster's sources when the cluster starts, so a cluster in the store has one.
  const { manifests, scan } = await workloadDetails(detailsOf(signedIn, route.cluster), entry.findings, row, loadedOnly);
  const scanRef = row?.controls.kind === 'counts' ? row.configuration : null;
  const summary = last && scanRef && scan?.kind === 'not-stored' ? configurationSummary(last.data, scanRef) : undefined;
  return (
    <WorkloadPage
      signedIn={signedIn}
      cluster={route.cluster}
      at={at}
      tab="findings"
      picker={f?.newestScan ? <NewestScan at={f.newestScan} live={entry.findings.state === 'read'} /> : undefined}
      renderedAt={renderedAt}
    >
      <WorkloadFindings
        findings={entry.findings}
        hints={grantHint(entry.config, serverSettings().mode)}
        row={row}
        manifests={manifests}
        scan={scan}
        summary={summary ? controlsFromSummary(summary) : []}
        learning={learning}
        show={{ fixedOnly, loadedOnly, base: workloadHref(route.cluster, workload, 'findings') }}
      />
    </WorkloadPage>
  );
}
