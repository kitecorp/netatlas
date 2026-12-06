import type { Metadata } from 'next';
import { Behaviour } from '@/components/workloads/Behaviour';
import { WorkloadPage, workloadAt, workloadTitle, type WorkloadRoute } from '@/components/workloads/WorkloadPage';
import { behaviourLastLine, behaviourSearch } from '@/model/behaviour';
import { connectionsNote, shownRecords } from '@/model/connections-note';
import { containerRecords, windowOf } from '@/model/observed';
import { workloadHref } from '@/model/workloads-page';
import { detailsOf, workloadBehaviour } from '@/server/findings-details';
import { serverSettings } from '@/server/settings';
import { requireSession } from '@/server/signed-in';
import { grantHint, RELEASE_VERSIONS } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<WorkloadRoute> }): Promise<Metadata> {
  return workloadTitle(await params, 'behaviour');
}

/**
 * A workload's Behaviour tab: what Kubescape's node agent saw each of its containers do while it learned it. The page
 * reads the store, then asks Kubescape for the current profiles of the workload's containers, which the poll keeps only
 * the connections of; each change of the connections renders it again.
 */
export default async function WorkloadBehaviourPage({ params, searchParams }: { params: Promise<WorkloadRoute>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const signedIn = await requireSession();
  const route = await params;
  const search = behaviourSearch(await searchParams);
  const at = workloadAt(signedIn, route);
  const renderedAt = new Date().toISOString();
  if (at.kind === 'not-read') return <WorkloadPage signedIn={signedIn} cluster={route.cluster} at={at} tab="behaviour" renderedAt={renderedAt} />;
  const { entry, c, r, g, workload } = at;
  const note = connectionsNote(c, RELEASE_VERSIONS);
  const entries = note.kind === 'records' ? containerRecords(r, g, shownRecords(c, note), workload.id) : [];
  const profiles = entries.flatMap((e) => e.profiles);
  // The reader is registered with the cluster's sources when the cluster starts, so a cluster in the store has one.
  const details = await workloadBehaviour(detailsOf(signedIn, route.cluster), entry.connections, profiles);
  return (
    <WorkloadPage signedIn={signedIn} cluster={route.cluster} at={at} tab="behaviour" renderedAt={renderedAt}>
      <Behaviour
        note={note}
        hints={grantHint(entry.config, serverSettings().mode)}
        entries={entries}
        details={details}
        search={search}
        action={workloadHref(route.cluster, workload, 'behaviour')}
        lastLine={behaviourLastLine(windowOf(profiles))}
      />
    </WorkloadPage>
  );
}
