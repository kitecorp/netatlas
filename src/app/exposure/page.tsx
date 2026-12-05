import { ChooseCluster } from '@/components/frame/ChooseCluster';
import { EXPOSURE_CHOOSE } from '@/model/exposure-page';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

/** The Exposure view shows one cluster at a time, so with All clusters chosen it asks for one. */
export default async function ExposureIndex() {
  const signedIn = await requireSession();
  return <ChooseCluster signedIn={signedIn} view="exposure" title="Exposure" ask={EXPOSURE_CHOOSE} renderedAt={new Date().toISOString()} />;
}
