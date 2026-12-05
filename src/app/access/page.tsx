import { ChooseCluster } from '@/components/frame/ChooseCluster';
import { ACCESS_CHOOSE } from '@/model/access-page';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

/** Access shows one cluster's Roles and bindings at a time, so with All clusters chosen it asks for one. */
export default async function AccessIndex() {
  const signedIn = await requireSession();
  return <ChooseCluster signedIn={signedIn} view="access" title="Access" ask={ACCESS_CHOOSE} renderedAt={new Date().toISOString()} />;
}
