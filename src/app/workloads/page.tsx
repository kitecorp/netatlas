import { ChooseCluster } from '@/components/frame/ChooseCluster';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

/** The Workloads view shows one cluster at a time, so with All clusters chosen it asks for one. */
export default async function WorkloadsIndex() {
  const signedIn = await requireSession();
  return <ChooseCluster signedIn={signedIn} view="workloads" title="Workloads" ask="Choose a cluster to see its workloads." renderedAt={new Date().toISOString()} />;
}
