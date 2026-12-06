import type { Metadata } from 'next';
import { ChooseCluster } from '@/components/frame/ChooseCluster';
import { EXPOSURE_CHOOSE } from '@/model/exposure-page';
import { viewTitle } from '@/model/page-title';
import { requireSession } from '@/server/signed-in';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: viewTitle('exposure') };

/** The Exposure view shows one cluster at a time, so with All clusters chosen it asks for one. */
export default async function ExposureIndex() {
  const signedIn = await requireSession();
  return <ChooseCluster signedIn={signedIn} view="exposure" ask={EXPOSURE_CHOOSE} renderedAt={new Date().toISOString()} />;
}
